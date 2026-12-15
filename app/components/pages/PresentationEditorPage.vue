<script setup lang="ts">
/**
 * The deck editor (docs/spec-meeting-presentations.md): title and description,
 * the slides (upload, PDF import, live poll slides, reorder, alt text, delete), who sees it and when, and
 * Present. Mounted under /admin/presentations/[id] and
 * /manage/presentations/[id]; it navigates under the base it was opened from.
 * Every write goes through /api/org/presentations, behind the `meetings` area.
 */
import { toast } from "vue-sonner";
import { SLIDE_IMAGE_ACCEPT, SLIDE_IMAGE_TYPES, requestMessage, type EditorSlide } from "#core/shared/presentations/editor";
import { PREPARING_PHOTO, fitPhoto } from "#core/app/utils/photo-upload";
import { MAX_ALT_TEXT_LENGTH, MAX_DECK_TITLE_LENGTH, MAX_SLIDES_PER_DECK, MAX_SLIDE_IMAGE_BYTES, SLIDE_KINDS, isSlideKind } from "#core/shared/presentations/slides";
import { slideImageUrl } from "#core/shared/presentations/viewer";
import { ImportRefused, PDF_ACCEPT, isPdfFile } from "#core/shared/presentations/import";
import type { Poll } from "#core/app/composables/usePolls";

const props = defineProps<{ presentationId: string }>();

const { confirm } = useConfirm();
// Below 768 px a deck is viewed and presented, not edited (plan-ux-rollout 2.8).
const phone = usePhoneLayout();
const { buildOrgPath, navigateToOrg } = useOrgNavigation();
const base = usePresentationsBase();
const orgIdState = useState<string | null>("selectedOrgId", () => null);
const deckId = computed(() => props.presentationId);
const editor = usePresentationEditor(orgIdState, deckId);
const state = editor.state;

const { selectedOrgId } = await useSelectedOrg();
const orgId = computed(() => selectedOrgId.value);

const loadError = ref<string | null>(null);
const loaded = ref(false);
async function load() {
  if (!orgId.value) return;
  loadError.value = null;
  try {
    await editor.load();
    details.title = state.deck?.title ?? "";
    details.description = state.deck?.description ?? "";
  } catch (e: any) {
    loadError.value = e?.statusCode === 404 || e?.status === 404 ? "This presentation no longer exists." : requestMessage(e, "Couldn't load this presentation.");
  } finally {
    loaded.value = true;
  }
}
onMounted(load);
watch(orgId, (next, previous) => next && next !== previous && load());

const deck = computed(() => state.deck);
const published = computed(() => deck.value?.status === "published");
// One write per button; different writes run side by side, so none is dropped.
const saves = useSaving({ rows: true });
const detailsSaving = useSaving();
const sheetSaving = useSaving();

/** Run one write; a failure is a toast and changes nothing. */
async function run(name: string, work: () => Promise<void>, fallback: string, done?: string, choice?: unknown) {
  const held = name === "details" ? detailsSaving : name === "alt" || name === "live" ? sheetSaving : saves;
  return await held.run(
    name,
    async () => {
      try {
        await work();
        if (done) toast.success(done);
        return true;
      } catch (e) {
        toast.error(requestMessage(e, fallback));
        return false;
      }
    },
    choice === undefined ? undefined : { choice }
  );
}

// ---- Details ----
const details = reactive({ title: "", description: "" });
const detailsDirty = computed(
  () => !!deck.value && (details.title.trim() !== deck.value.title || (details.description.trim() || null) !== (deck.value.description || null))
);
function saveDetails() {
  if (!details.title.trim()) return toast.error("Title is required");
  return run("details", () => editor.patch({ title: details.title.trim(), description: details.description.trim() || null }), "Couldn't save the presentation", "Saved");
}

// ---- Who sees it ----
function togglePublished() {
  const next = published.value ? "draft" : "published";
  return run("status", () => editor.patch({ status: next }), "Couldn't change the presentation", next === "published" ? "Published" : "Back to draft");
}
function setShowBefore(value: boolean) {
  return run("early", () => editor.patch({ show_before_meeting: value }), "Couldn't change the presentation", undefined, value);
}

// ---- Slides ----
const fileInput = ref<HTMLInputElement | null>(null);
const uploading = computed(() => state.upload);
const full = computed(() => state.slides.length >= MAX_SLIDES_PER_DECK);

// ---- PDF import: each page becomes a slide after the last one ----
const pdfInput = ref<HTMLInputElement | null>(null);
const pdfImport = usePresentationImport(orgIdState);
const importState = pdfImport.state;
const sending = computed(() => !!state.upload || pdfImport.running.value);
const appendSlide = (slide: EditorSlide) => (state.slides = [...state.slides, slide]);

function reportImport(result: { status: string; stored: number }) {
  if (result.status !== "done") return;
  toast.success(`${result.stored} page${result.stored === 1 ? "" : "s"} imported`);
  pdfImport.close();
}
async function importPdf(file: File) {
  if (sending.value) return;
  try {
    reportImport(await pdfImport.start(file, async () => ({ deckId: props.presentationId, slidesInDeck: state.slides.length }), { onSlide: appendSlide }));
  } catch (e) {
    toast.error(e instanceof ImportRefused ? e.message : requestMessage(e, "Couldn't import this PDF"));
  }
}
async function retryImport() {
  const result = await pdfImport.retry();
  if (result) reportImport(result);
}
function onPickPdf(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file) void importPdf(file);
}
/** A dropped PDF is imported; dropped images are uploaded. */
function onDrop(files: File[]) {
  const pdfs = files.filter(isPdfFile);
  if (!pdfs.length) return upload(files);
  if (pdfs.length < files.length || pdfs.length > 1) toast.error("Drop one PDF on its own, or images without a PDF.");
  else void importPdf(pdfs[0]!);
}

/** Photos being redrawn to fit the 4 MB cap before they're sent (fitPhoto). */
const preparing = ref(false);
async function upload(picked: File[]) {
  if (!picked.length || sending.value || preparing.value) return;
  preparing.value = true;
  const files: File[] = [];
  try {
    for (const f of picked) files.push((await fitPhoto(f, { maxBytes: MAX_SLIDE_IMAGE_BYTES, types: SLIDE_IMAGE_TYPES })).file);
  } finally {
    preparing.value = false;
  }
  const result = await editor.uploadImages(files);
  const stored = result.total - result.failed.length;
  if (stored) toast.success(`${stored} slide${stored === 1 ? "" : "s"} added`);
  for (const failure of result.failed.slice(0, 3)) toast.error(`${failure.name}: ${failure.message}`);
  if (result.failed.length > 3) toast.error(`${result.failed.length - 3} more images were not added.`);
}
function onPick(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  void upload(files);
}

const slides = computed<EditorSlide[]>({
  get: () => state.slides,
  set: (next) => {
    editor.reorder(next).catch((e) => toast.error(requestMessage(e, "Couldn't save the new order")));
  },
});

const kindLabel = (kind: string) => (isSlideKind(kind) ? SLIDE_KINDS[kind].label : "Slide");
const kindIcon = (kind: string) => (isSlideKind(kind) ? SLIDE_KINDS[kind].icon : "lucide:square");
const slideName = (index: number) => `slide ${index + 1}`;

async function removeSlide(slide: EditorSlide, index: number) {
  if (!(await confirm({ title: `Delete ${slideName(index)}?`, body: "Its image is deleted too. This cannot be undone.", confirmLabel: "Delete", destructive: true }))) return;
  await run(`slide-${slide.id}`, () => editor.removeSlide(slide.id), "Couldn't delete the slide", "Slide deleted");
}

// ---- Live slides: a poll of this community, any status ----
const { fetchOrgPolls } = usePolls();
const polls = ref<Poll[] | null>(null);
const pollsError = ref<string | null>(null);
const pollsLoading = ref(false);
async function loadPolls() {
  if (pollsLoading.value) return;
  pollsLoading.value = true;
  pollsError.value = null;
  try {
    polls.value = (await fetchOrgPolls(["draft", "open", "closed"])).polls;
  } catch (e: any) {
    pollsError.value =
      e?.statusCode === 403 || e?.status === 403 ? "You can't see this community's polls." : requestMessage(e, "Couldn't load the polls.");
  } finally {
    pollsLoading.value = false;
  }
}
const pollsById = computed(() => new Map((polls.value ?? []).map((p) => [p.id, p])));
/** The poll a live slide shows: the poll, `gone` once the list is in and it is not there, or null while unknown. */
const slidePoll = (slide: EditorSlide): Poll | "gone" | null => {
  if (slide.kind !== "poll" || !slide.live_ref || !polls.value) return null;
  return pollsById.value.get(slide.live_ref) ?? "gone";
};
// The cards name each live slide's poll: read the list once the deck has one.
watch(
  () => state.slides.some((s) => s.kind === "poll"),
  (has) => has && !polls.value && void loadPolls(),
  { immediate: true }
);

const showLive = ref(false);
function openLivePicker() {
  showLive.value = true;
  if (!polls.value || pollsError.value) void loadPolls();
}
const POLL_STATUS_LABEL: Record<string, string> = { draft: "Draft", open: "Open", closed: "Closed" };
async function addPollSlide(poll: Poll) {
  if (await run("live", () => editor.addLiveSlide("poll", poll.id).then(() => undefined), "Couldn't add the live slide", "Live slide added")) showLive.value = false;
}

// ---- Alt text ----
const altSlide = ref<EditorSlide | null>(null);
const altIndex = ref(0);
const altText = ref("");
const showAlt = computed({
  get: () => !!altSlide.value,
  set: (open) => {
    if (!open) altSlide.value = null;
  },
});
function editAlt(slide: EditorSlide, index: number) {
  altSlide.value = slide;
  altIndex.value = index;
  altText.value = slide.alt_text ?? "";
}
async function saveAlt() {
  const slide = altSlide.value;
  if (!slide) return;
  if (await run("alt", () => editor.saveAltText(slide.id, altText.value), "Couldn't save the alt text", "Alt text saved")) altSlide.value = null;
}

// ---- The meetings it is on (attached from a meeting's form) ----
const deckMeetings = computed(() =>
  [...(deck.value?.meetings ?? [])].sort((a, b) => String(b.meeting_date ?? "").localeCompare(String(a.meeting_date ?? "")))
);
const meetingWhen = (d: string | null) =>
  d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "No date set";

// ---- Present, delete ----
const viewerHref = computed(() => buildOrgPath(base.viewer(props.presentationId, { present: true })));
const viewHref = computed(() => buildOrgPath(base.viewer(props.presentationId)));

async function removeDeck() {
  const n = state.slides.length;
  const ok = await confirm({
    title: "Delete this presentation?",
    body: n ? `Its ${n} slide${n === 1 ? "" : "s"} and their images are deleted too. This cannot be undone.` : "This cannot be undone.",
    confirmLabel: "Delete",
    destructive: true,
  });
  if (!ok) return;
  if (await run("delete", () => editor.removeDeck(), "Couldn't delete the presentation", "Presentation deleted")) await navigateToOrg(base.list());
}
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :title="deck?.title || 'Presentation'"
        :description="deck ? `${published ? 'Published' : 'Draft'} · ${state.slides.length} slide${state.slides.length === 1 ? '' : 's'}` : undefined"
        :back-to="buildOrgPath(base.list())"
        back-label="Presentations"
      >
        <template v-if="deck" #actions>
          <AppButton variant="outline" :saving="saves.is('status')" data-testid="deck-publish" @click="togglePublished">
            <Icon :name="published ? 'lucide:eye-off' : 'lucide:send'" class="size-4 mr-1.5" />
            {{ published ? "Unpublish" : "Publish" }}
          </AppButton>
          <AppButton as-child :class="{ 'pointer-events-none opacity-50': !state.slides.length }">
            <NuxtLink :to="viewerHref" :aria-disabled="!state.slides.length" :tabindex="state.slides.length ? undefined : -1" data-testid="deck-present">
              <Icon name="lucide:play" class="size-4 mr-1.5" />
              Present
            </NuxtLink>
          </AppButton>
        </template>
      </AppPageHeader>

      <div v-if="!loaded" class="flex justify-center py-16">
        <span class="spinner-ios" role="status" aria-label="Loading presentation" />
      </div>

      <div v-else-if="loadError || !deck" class="ios-card">
        <AppEmptyState icon="lucide:presentation" title="Presentation not available" :description="loadError || 'This presentation could not be loaded.'" size="sm">
          <template #actions>
            <AppButton as-child variant="outline">
              <NuxtLink :to="buildOrgPath(base.list())">Back to presentations</NuxtLink>
            </AppButton>
          </template>
        </AppEmptyState>
      </div>

      <AppDeskOnly
        v-else-if="phone"
        label="Edit this presentation on a computer"
        hint="Open it on a computer to add, reorder and describe its slides."
      >
        <section class="ios-card p-4 space-y-3" data-testid="deck-phone-view">
          <p v-if="deck?.description" class="type-meta">{{ deck.description }}</p>
          <p class="type-meta">
            {{ deckMeetings.length ? `On ${deckMeetings.map((m) => m.title || "Untitled meeting").join(", ")}` : "Not on a meeting yet" }}
          </p>
          <ul v-if="state.slides.length" class="grid grid-cols-2 gap-2">
            <li v-for="(s, i) in state.slides" :key="s.id" class="slide-thumb t-bg-subtle rounded-lg overflow-hidden">
              <img v-if="s.kind === 'image' && s.file" :src="slideImageUrl(s.file, 480)" :alt="s.alt_text || `Slide ${i + 1}`" class="size-full object-contain" loading="lazy" decoding="async" />
              <span v-else class="type-meta flex items-center gap-1"><Icon :name="kindIcon(s.kind)" class="size-4" aria-hidden="true" />{{ kindLabel(s.kind) }}</span>
            </li>
          </ul>
          <AppButton v-if="state.slides.length" as-child variant="outline" size="sm">
            <NuxtLink :to="viewHref" data-testid="deck-phone-view-link">
              <Icon name="lucide:eye" class="size-4 mr-1.5" />
              View
            </NuxtLink>
          </AppButton>
        </section>
      </AppDeskOnly>

      <template v-else>
        <!-- Details -->
        <section class="ios-card p-4 sm:p-5" aria-labelledby="deck-details-heading">
          <h2 id="deck-details-heading" class="type-card t-text">Details</h2>
          <form class="mt-4 space-y-4" :ref="detailsSaving.root" @submit.prevent="saveDetails">
            <div>
              <label for="deck-title" class="block text-sm font-medium t-text-secondary mb-1.5">Title</label>
              <AppInput id="deck-title" v-model="details.title" :maxlength="MAX_DECK_TITLE_LENGTH" />
            </div>
            <div>
              <label for="deck-description" class="block text-sm font-medium t-text-secondary mb-1.5">Description (optional)</label>
              <AppTextarea id="deck-description" v-model="details.description" rows="2" />
            </div>
            <div class="flex justify-end">
              <AppButton type="submit" :saving="detailsSaving.is('details')" :disabled="!detailsDirty">
                Save details
              </AppButton>
            </div>
          </form>

          <div class="mt-4 flex items-start justify-between gap-4 border-t t-border pt-4">
            <div class="min-w-0">
              <label for="deck-early" class="text-sm font-medium t-text">Let members see this before the meeting</label>
              <p class="mt-0.5 text-sm t-text-muted">
                Off: members see it once a meeting it is on has started. Either way it has to be published and on a published meeting.
              </p>
            </div>
            <AppSwitch id="deck-early" :model-value="saves.choice('early', deck.show_before_meeting)" :disabled="saves.is('early')" @update:model-value="setShowBefore" />
          </div>
        </section>

        <!-- Meetings -->
        <section class="ios-card p-4 sm:p-5" aria-labelledby="deck-meetings-heading" data-testid="deck-meetings">
          <h2 id="deck-meetings-heading" class="type-card t-text">Meetings</h2>
          <ul v-if="deckMeetings.length" class="mt-3 divide-y t-border">
            <li v-for="m in deckMeetings" :key="m.id" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2 text-sm">
              <span class="min-w-0 truncate t-text">{{ m.title || "Untitled meeting" }}</span>
              <span class="shrink-0 t-text-muted">
                {{ meetingWhen(m.meeting_date) }}<span v-if="!m.is_published"> · Not published</span>
              </span>
            </li>
          </ul>
          <p class="mt-2 text-sm t-text-muted">
            {{ deckMeetings.length ? "Members reach it from these meetings." : "Not on a meeting yet, so members cannot see it." }}
            Attach it in a meeting's form on the
            <NuxtLink :to="buildOrgPath(base.meetings())" class="t-accent-app underline">Meetings</NuxtLink> page.
          </p>
        </section>

        <!-- Slides -->
        <section class="space-y-3" aria-labelledby="deck-slides-heading">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="deck-slides-heading" class="type-card t-text">Slides</h2>
              <p v-if="state.slides.length > 1" class="text-sm t-text-muted">Drag to reorder, or use the arrows. With one of a slide's buttons focused, Alt and an arrow key moves it.</p>
            </div>
            <div class="flex items-center gap-3">
              <p v-if="preparing" class="text-sm t-text-muted" role="status" aria-live="polite">
                <span class="spinner-ios spinner-ios--sm mr-1.5 align-middle" />
                {{ PREPARING_PHOTO }}
              </p>
              <p v-else-if="uploading" class="text-sm t-text-muted" role="status" aria-live="polite">
                <span class="spinner-ios spinner-ios--sm mr-1.5 align-middle" />
                Uploading {{ Math.min(uploading.done + 1, uploading.total) }} of {{ uploading.total }}
              </p>
              <input ref="fileInput" type="file" class="sr-only" :accept="SLIDE_IMAGE_ACCEPT" multiple tabindex="-1" aria-hidden="true" data-testid="slide-file-input" @change="onPick" />
              <input ref="pdfInput" type="file" class="sr-only" :accept="PDF_ACCEPT" tabindex="-1" aria-hidden="true" data-testid="pdf-file-input" @change="onPickPdf" />
              <AppButton variant="outline" :disabled="sending || full" data-testid="deck-import-pdf" @click="pdfInput?.click()">
                <Icon name="lucide:file-up" class="size-4 mr-1.5" />
                Import PDF
              </AppButton>
              <AppButton variant="outline" :disabled="sending || full" @click="fileInput?.click()">
                <Icon name="lucide:image-plus" class="size-4 mr-1.5" />
                Upload images
              </AppButton>
              <AppButton variant="outline" :disabled="sending || full" data-testid="deck-add-live" @click="openLivePicker">
                <Icon name="lucide:radio" class="size-4 mr-1.5" />
                Live slide
              </AppButton>
            </div>
          </div>
          <p v-if="full" class="text-sm t-text-muted">A presentation holds at most {{ MAX_SLIDES_PER_DECK }} slides.</p>

          <PresentationsImportStatus v-if="importState" :state="importState" @cancel="pdfImport.cancel()" @retry="retryImport" @dismiss="pdfImport.close()" />

          <AppDropTarget :accepts="['Files']" :disabled="sending || full" @files="onDrop">
            <div v-if="!state.slides.length" class="ios-card">
              <AppEmptyState
                icon="lucide:images"
                title="No slides yet"
                description="Import a PDF (each page becomes a slide, up to 100 pages), upload JPEG, PNG or WebP images, up to 4 MB each, or add a live slide that shows a poll. You can also drop a PDF or images here."
                size="sm"
              >
                <template #actions>
                  <AppButton :disabled="sending" @click="pdfInput?.click()">
                    <Icon name="lucide:file-up" class="size-4 mr-1.5" />
                    Import PDF
                  </AppButton>
                  <AppButton variant="outline" :disabled="sending" @click="fileInput?.click()">
                    <Icon name="lucide:image-plus" class="size-4 mr-1.5" />
                    Upload images
                  </AppButton>
                  <AppButton variant="outline" :disabled="sending" @click="openLivePicker">
                    <Icon name="lucide:radio" class="size-4 mr-1.5" />
                    Live slide
                  </AppButton>
                </template>
              </AppEmptyState>
            </div>

            <AppSortable
              v-else
              v-model="slides"
              item-key="id"
              label="slide"
              :item-name="() => 'slide'"
              handle=".slide-grip"
              orientation="both"
              :undo="false"
              class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
              data-testid="slide-grid"
            >
              <template #item="{ element, index, count, moveTo }">
                <div class="ios-card overflow-hidden" :data-slide-id="element.id">
                  <div class="slide-thumb slide-grip t-bg-subtle">
                    <img
                      v-if="element.kind === 'image' && element.file"
                      :src="slideImageUrl(element.file, 480)"
                      :alt="element.alt_text || `Slide ${index + 1}`"
                      class="size-full object-contain"
                      loading="lazy"
                      decoding="async"
                      draggable="false"
                    />
                    <div v-else-if="element.kind === 'image'" class="flex flex-col items-center gap-1 t-text-muted">
                      <Icon :name="kindIcon(element.kind)" class="size-6" aria-hidden="true" />
                      <span class="text-xs">Image missing</span>
                    </div>
                    <div v-else class="flex w-full flex-col items-center gap-1 px-3 text-center" data-testid="live-slide-thumb">
                      <span class="inline-flex items-center gap-1 rounded-md t-bg-accent/15 t-text-accent px-2 py-0.5 type-micro font-semibold uppercase tracking-wide">
                        <Icon name="lucide:radio" class="size-3" aria-hidden="true" />
                        Live · {{ kindLabel(element.kind) }}
                      </span>
                      <span v-if="slidePoll(element) === 'gone'" class="text-xs t-text-muted">Poll no longer available</span>
                      <span v-else-if="slidePoll(element)" class="line-clamp-2 text-sm font-medium t-text">{{ (slidePoll(element) as Poll).title }}</span>
                      <span v-else class="text-xs t-text-muted">{{ pollsError ? "Poll" : "Loading poll…" }}</span>
                    </div>
                  </div>
                  <p
                    v-if="element.kind === 'poll' && slidePoll(element) && slidePoll(element) !== 'gone' && (slidePoll(element) as Poll).status === 'draft'"
                    class="flex items-start gap-1.5 px-2 pt-1.5 text-xs text-warning"
                  >
                    <Icon name="lucide:eye-off" class="mt-px size-3.5 shrink-0" aria-hidden="true" />
                    Draft poll: members will not see this slide
                  </p>
                  <div class="flex items-center gap-0.5 px-2 py-1.5">
                    <span class="min-w-0 flex-1 truncate text-sm t-text-secondary tabular-nums">
                      {{ index + 1 }}
                      <span v-if="element.kind === 'image' && !element.alt_text" class="t-text-muted"> · no alt text</span>
                    </span>
                    <AppButton type="button" size="icon" variant="ghost" class="size-8" :disabled="index === 0" :aria-label="`Move ${slideName(index)} earlier`" @click="moveTo(index - 1)">
                      <Icon name="lucide:chevron-left" class="size-4" />
                    </AppButton>
                    <AppButton type="button" size="icon" variant="ghost" class="size-8" :disabled="index === count - 1" :aria-label="`Move ${slideName(index)} later`" @click="moveTo(index + 1)">
                      <Icon name="lucide:chevron-right" class="size-4" />
                    </AppButton>
                    <AppButton v-if="element.kind === 'image'" type="button" size="icon" variant="ghost" class="size-8" :aria-label="`Alt text for ${slideName(index)}`" @click="editAlt(element, index)">
                      <Icon name="lucide:text-cursor-input" class="size-4" />
                    </AppButton>
                    <AppButton type="button" size="icon" variant="ghost" class="size-8" :aria-label="`Delete ${slideName(index)}`" :disabled="saves.is(`slide-${element.id}`)" @click="removeSlide(element, index)">
                      <Icon name="lucide:trash-2" class="size-4 text-destructive" />
                    </AppButton>
                  </div>
                </div>
              </template>
            </AppSortable>
          </AppDropTarget>
        </section>

        <!-- Delete -->
        <section class="flex flex-wrap items-center justify-between gap-3 border-t t-border pt-4">
          <p class="text-sm t-text-muted">Deleting a presentation deletes its slides and their images. Meetings it was on stay.</p>
          <AppButton variant="outline" :saving="saves.is('delete')" saving-label="Deleting…" data-testid="deck-delete" @click="removeDeck">
            <Icon name="lucide:trash-2" class="size-4 mr-1.5 text-destructive" />
            Delete presentation
          </AppButton>
        </section>
      </template>
    </PageContainer>

    <!-- Both sheets here open over the slide canvas: recede off (plan-ux-rollout W0.5). -->
    <AppBottomSheet v-model:open="showLive" :recede="false" title="Add a live slide" description="It shows a poll as it stands while you present. Results stay hidden in the room until you reveal them." size="md">
      <div :ref="sheetSaving.root" class="py-2" data-testid="live-poll-picker">
        <div v-if="pollsLoading && !polls" class="flex justify-center py-8">
          <span class="spinner-ios" role="status" aria-label="Loading polls" />
        </div>
        <p v-else-if="pollsError" class="text-sm t-text-muted">{{ pollsError }}</p>
        <p v-else-if="!polls?.length" class="text-sm t-text-muted">
          This community has no polls yet. Create one on the
          <NuxtLink :to="buildOrgPath('/polls')" class="t-accent-app underline">Decisions</NuxtLink> page.
        </p>
        <ul v-else class="divide-y t-border">
          <li v-for="poll in polls" :key="poll.id">
            <!-- allow-raw-button: a poll row in a list -->
            <button
              type="button"
              class="flex w-full items-center gap-3 py-3 text-left disabled:opacity-50"
              @click="addPollSlide(poll)"
            >
              <Icon name="lucide:vote" class="size-5 shrink-0 t-text-muted" aria-hidden="true" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium t-text">{{ poll.title }}</span>
                <span class="block text-xs t-text-muted">
                  {{ POLL_STATUS_LABEL[poll.status] ?? poll.status }} · {{ poll.options?.length ?? 0 }} option{{ (poll.options?.length ?? 0) === 1 ? "" : "s" }}
                  <template v-if="poll.status === 'draft'"> · members will not see it until it opens</template>
                </span>
              </span>
              <Icon name="lucide:plus" class="size-4 shrink-0 t-text-muted" aria-hidden="true" />
            </button>
          </li>
        </ul>
      </div>
      <template #footer>
        <AppButton type="button" variant="outline" @click="showLive = false">Cancel</AppButton>
      </template>
    </AppBottomSheet>

    <AppBottomSheet v-model:open="showAlt" :recede="false" :title="`Alt text for ${slideName(altIndex)}`" description="Say what the slide shows, for people who cannot see it." size="md">
      <form id="slide-alt-form" :ref="sheetSaving.root" class="space-y-3 py-2" @submit.prevent="saveAlt">
        <div v-if="altSlide?.file" class="slide-thumb t-bg-subtle rounded-lg overflow-hidden">
          <img :src="slideImageUrl(altSlide.file, 960)" alt="" class="size-full object-contain" />
        </div>
        <div>
          <label for="slide-alt-text" class="block text-sm font-medium t-text-secondary mb-1.5">Alt text</label>
          <AppTextarea id="slide-alt-text" v-model="altText" rows="4" :maxlength="MAX_ALT_TEXT_LENGTH" />
          <p class="mt-1 text-xs t-text-muted tabular-nums">{{ altText.length }} / {{ MAX_ALT_TEXT_LENGTH }}</p>
        </div>
      </form>
      <template #footer>
        <AppButton type="button" variant="outline" @click="showAlt = false">Cancel</AppButton>
        <AppButton type="submit" form="slide-alt-form" :saving="sheetSaving.is('alt')">
          Save alt text
        </AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
.slide-thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 16 / 9;
}
.slide-grip {
  cursor: grab;
}
</style>
