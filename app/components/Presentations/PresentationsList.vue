<script setup lang="ts">
/**
 * The Presentations tab of the meetings work page
 * (docs/spec-meeting-presentations.md): every deck of the community, New, and
 * Import PDF (a new draft deck titled from the file name, one slide a page).
 * Reads and writes go through /api/org/presentations, behind the `meetings`
 * area, so an admin, a manager with the grant and a helper work it the same way.
 */
import { toast } from "vue-sonner";
import { requestMessage } from "#core/shared/presentations/editor";
import { MAX_DECK_TITLE_LENGTH } from "#core/shared/presentations/slides";
import { slideImageUrl } from "#core/shared/presentations/viewer";
import { ImportRefused, PDF_ACCEPT, deckTitleFromFileName } from "#core/shared/presentations/import";

interface DeckRow {
  id: string;
  title: string;
  description: string | null;
  status: "draft" | "published";
  slideCount: number;
  firstSlide: { id: string; kind: string; file: string | null } | null;
  meetings: Array<{ id: string; title: string | null }>;
}

const props = defineProps<{ orgId: string | null }>();

const { buildOrgPath, navigateToOrg } = useOrgNavigation();
const base = usePresentationsBase();

const { data, status, refresh } = useAsyncData<{ presentations: DeckRow[] }>(
  `hoa-presentations-${props.orgId}`,
  async () => {
    if (!props.orgId) return { presentations: [] };
    try {
      return await $fetch<{ presentations: DeckRow[] }>("/api/org/presentations", { query: { orgId: props.orgId } });
    } catch (e) {
      console.error("Error fetching presentations:", e);
      return { presentations: [] };
    }
  },
  { watch: [() => props.orgId], server: false }
);
const decks = computed(() => data.value?.presentations ?? []);
const loading = computed(() => status.value === "pending" && !data.value);

// ---- New ----
const showNew = ref(false);
const saving = ref(false);
const form = reactive({ title: "", description: "" });

function openNew() {
  form.title = "";
  form.description = "";
  showNew.value = true;
}

// ---- Import PDF: a new draft deck, then every page as a slide ----
const pdfInput = ref<HTMLInputElement | null>(null);
const pdfImport = usePresentationImport(toRef(props, "orgId"));
const importState = pdfImport.state;
function openImport() {
  if (!pdfImport.running.value) pdfInput.value?.click();
}
defineExpose({ openNew, openImport });

async function finishImport(result: { status: string; deckId: string; stored: number }) {
  // Stopped or failed: the new deck is listed with what it holds so far.
  if (result.status !== "done") return void refresh();
  pdfImport.close();
  toast.success(`${result.stored} page${result.stored === 1 ? "" : "s"} imported`);
  await navigateToOrg(base.editor(result.deckId));
}
async function importPdf(file: File) {
  const orgId = props.orgId;
  if (!orgId) return toast.error("No organization selected");
  try {
    const result = await pdfImport.start(file, async () => {
      const res = await $fetch<{ presentation: { id: string } }>("/api/org/presentations", {
        method: "POST",
        body: { orgId, title: deckTitleFromFileName(file.name), description: null },
      });
      return { deckId: res.presentation.id, slidesInDeck: 0 };
    });
    await finishImport(result);
  } catch (e) {
    toast.error(e instanceof ImportRefused ? e.message : requestMessage(e, "Couldn't import this PDF"));
  }
}
async function retryImport() {
  const result = await pdfImport.retry();
  if (result) await finishImport(result);
}
function dismissImport() {
  pdfImport.close();
  void refresh();
}
function onPickPdf(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file) void importPdf(file);
}

async function create() {
  if (!props.orgId) return toast.error("No organization selected");
  if (!form.title.trim()) return toast.error("Title is required");
  saving.value = true;
  try {
    const res = await $fetch<{ presentation: { id: string } }>("/api/org/presentations", {
      method: "POST",
      body: { orgId: props.orgId, title: form.title, description: form.description || null },
    });
    showNew.value = false;
    await navigateToOrg(base.editor(res.presentation.id));
  } catch (e) {
    toast.error(requestMessage(e, "Couldn't create the presentation"));
  } finally {
    saving.value = false;
  }
}

const slideCountLabel = (n: number) => `${n} slide${n === 1 ? "" : "s"}`;
const meetingsLabel = (deck: DeckRow) =>
  deck.meetings.length === 1 ? deck.meetings[0]!.title || "1 meeting" : `${deck.meetings.length} meetings`;
</script>

<template>
  <div class="space-y-4" data-testid="presentations-list">
    <input ref="pdfInput" type="file" class="sr-only" :accept="PDF_ACCEPT" tabindex="-1" aria-hidden="true" data-testid="presentations-pdf-input" @change="onPickPdf" />
    <div v-if="importState" class="space-y-2">
      <PresentationsImportStatus :state="importState" @cancel="pdfImport.cancel()" @retry="retryImport" @dismiss="dismissImport" />
      <p v-if="importState.status !== 'running'" class="text-sm">
        <NuxtLink :to="buildOrgPath(base.editor(importState.deckId))" class="underline t-text-secondary">Open the presentation</NuxtLink>
      </p>
    </div>

    <div v-if="loading" class="flex justify-center py-10">
      <span class="spinner-ios" role="status" aria-label="Loading presentations" />
    </div>

    <div v-else-if="!decks.length" class="ios-card">
      <AppEmptyState
        icon="lucide:presentation"
        title="Show slides at a meeting"
        description="Build a deck from images, present it full screen in the room, and keep it with the meeting afterwards."
        :steps="['Create a presentation, or import a PDF', 'Add or reorder its slides', 'Publish it and present']"
        footnote="Members see a deck only once it is published."
        size="sm"
      >
        <template #actions>
          <AppButton @click="openNew">
            <Icon name="i-lucide-plus" class="size-4 mr-1.5" />
            New presentation
          </AppButton>
          <AppButton variant="outline" :disabled="pdfImport.running.value" @click="openImport">
            <Icon name="lucide:file-up" class="size-4 mr-1.5" />
            Import PDF
          </AppButton>
        </template>
      </AppEmptyState>
    </div>

    <ul v-else class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <li v-for="deck in decks" :key="deck.id" class="stagger-item">
        <NuxtLink
          :to="buildOrgPath(base.editor(deck.id))"
          class="ios-card block overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :aria-label="`${deck.title}, ${deck.status === 'published' ? 'published' : 'draft'}, ${slideCountLabel(deck.slideCount)}`"
        >
          <div class="deck-thumb t-bg-subtle">
            <img
              v-if="deck.firstSlide?.file"
              :src="slideImageUrl(deck.firstSlide.file, 480)"
              alt=""
              class="size-full object-contain"
              loading="lazy"
              decoding="async"
            />
            <Icon v-else name="lucide:presentation" class="size-8 t-text-muted" aria-hidden="true" />
          </div>
          <div class="p-4">
            <div class="flex items-center gap-2">
              <h3 class="min-w-0 flex-1 truncate font-semibold t-text">{{ deck.title }}</h3>
              <AppBadge :variant="deck.status === 'published' ? 'default' : 'secondary'">
                {{ deck.status === "published" ? "Published" : "Draft" }}
              </AppBadge>
            </div>
            <p class="mt-1 text-sm t-text-muted">
              {{ slideCountLabel(deck.slideCount) }}
              <span v-if="deck.meetings.length"> · {{ meetingsLabel(deck) }}</span>
            </p>
          </div>
        </NuxtLink>
      </li>
    </ul>

    <AppBottomSheet v-model:open="showNew" title="New presentation" description="Name it now; add its slides next." size="md">
      <form id="presentation-form" class="space-y-4 py-2" @submit.prevent="create">
        <div>
          <label for="presentation-title" class="block text-sm font-medium t-text-secondary mb-1.5">Title</label>
          <AppInput id="presentation-title" v-model="form.title" :maxlength="MAX_DECK_TITLE_LENGTH" placeholder="e.g. 2027 budget" />
        </div>
        <div>
          <label for="presentation-description" class="block text-sm font-medium t-text-secondary mb-1.5">Description (optional)</label>
          <AppTextarea id="presentation-description" v-model="form.description" rows="3" />
        </div>
      </form>
      <template #footer>
        <AppButton type="button" variant="outline" @click="showNew = false">Cancel</AppButton>
        <AppButton type="submit" form="presentation-form" :disabled="saving">
          <span v-if="saving" class="spinner-ios spinner-ios--sm mr-1.5" />
          Create presentation
        </AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
.deck-thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 16 / 9;
}
</style>
