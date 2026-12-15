<script setup lang="ts">
/**
 * The decision editor (docs/spec-decisions.md, "Pages" › Editor), mounted under
 * /admin/polls/[id] and /manage/polls/[id] (`new` for one not yet created).
 *
 *   1. Save draft        POST /create (a new one), else PATCH /:id and PUT /:id/options
 *   2. Images, PDFs      POST/DELETE /:id/options/:key/files, POST/DELETE /:id/cover,
 *                        each as it is picked (a saved option only)
 *   3. Open for votes    POST /:id/open?confirm=0 shows the preflight; confirm=1 opens
 *
 * Once open, only the summary, the write-up and a later deadline change; the
 * options are locked because votes were cast against what they said. A closed
 * decision is the community's record and is not edited.
 */
import { toast } from "vue-sonner";
import type { OpenPreflight } from "#core/shared/decisions/opening";
import { rulesSentence } from "#core/shared/decisions/opening";
import type { DecisionFileOut } from "#core/shared/decisions/files";
import {
  MAX_COST_NOTE_LENGTH,
  MAX_OPTIONS,
  MAX_OPTION_ATTACHMENTS,
  MAX_OPTION_IMAGES,
  MAX_OPTION_LABEL_LENGTH,
  MAX_OPTION_SUMMARY_LENGTH,
  MIN_OPTIONS,
  MAX_OPTION_IMAGE_BYTES,
  MAX_OPTION_ATTACHMENT_BYTES,
} from "#core/shared/decisions/records";
import { FILE_TOO_BIG, PREPARING_PHOTO, WEB_PHOTO_TYPES, fitPhoto } from "#core/app/utils/photo-upload";
import { MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH } from "#core/shared/decisions/editing";
import {
  blankOption,
  draftProblem,
  editorSnapshot,
  fieldsPayload,
  formFromDecision,
  openPayload,
  optionsFromDecision,
  optionsPayload,
  type EditorForm,
  type EditorOption,
} from "#core/shared/decisions/editor-form";
import type { Poll } from "#core/app/composables/usePolls";

const props = defineProps<{ decisionId: string }>();

const { confirm } = useConfirm();
// Below 768 px a decision is read, opened and extended, not written (plan-ux-rollout 2.8).
const phone = usePhoneLayout();
const { buildOrgPath, navigateToOrg } = useOrgNavigation();
const base = useDecisionsBase();
const polls = usePolls();
await useSelectedOrg();

const isNew = computed(() => props.decisionId === "new");
const decision = ref<Poll | null>(null);
const loaded = ref(false);
const loadError = ref<string | null>(null);

const form = reactive<EditorForm>(formFromDecision(null));
const options = ref<EditorOption[]>(optionsFromDecision(null));
const saved = ref<{ form: EditorForm; snapshot: string }>({ form: formFromDecision(null), snapshot: editorSnapshot(formFromDecision(null), options.value) });

const reqMessage = (e: any, fallback: string) => e?.data?.statusMessage || e?.data?.message || e?.statusMessage || fallback;

function fill(d: Poll | null) {
  decision.value = d;
  Object.assign(form, formFromDecision(d));
  options.value = optionsFromDecision(d);
  saved.value = { form: { ...form }, snapshot: editorSnapshot(form, options.value) };
}

async function load() {
  loadError.value = null;
  if (isNew.value) {
    fill(null);
    loaded.value = true;
    return;
  }
  try {
    fill((await polls.getDecision(props.decisionId)).decision);
  } catch (e: any) {
    const code = e?.statusCode ?? e?.status;
    loadError.value = code === 404 ? "This decision no longer exists." : code === 403 ? "Only whoever runs this community's decisions edits one." : reqMessage(e, "Couldn't load this decision.");
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

/** Files are saved as they upload: take the fresh lists without touching unsaved text. */
async function refreshFiles() {
  const fresh = (await polls.getDecision(props.decisionId)).decision;
  if (decision.value) decision.value = { ...decision.value, cover: fresh.cover } as Poll;
  const byKey = new Map(fresh.options.map((o) => [o.key, o]));
  options.value = options.value.map((o) => {
    const f = o.key ? byKey.get(o.key) : null;
    return f ? { ...o, images: f.images, attachments: f.attachments } : o;
  });
}

const status = computed(() => (isNew.value ? "new" : (decision.value?.status ?? "draft")));
const isDraft = computed(() => status.value === "new" || status.value === "draft");
const isOpen = computed(() => status.value === "open");
const isClosed = computed(() => status.value === "closed");
const ballot = computed(() => form.kind === "ballot");

const dirty = computed(() =>
  isOpen.value ? Object.keys(openPayload(form, saved.value.form)).length > 0 : editorSnapshot(form, options.value) !== saved.value.snapshot
);
const problem = computed(() => (isDraft.value ? draftProblem(form, options.value) : null));

const saving = useSaving();
/** The "open it?" sheet holds itself open while it opens. */
const opening = useSaving();
async function run(name: string, work: () => Promise<void>, fallback: string, hold = saving) {
  const done = await hold.run(name, async () => {
    try {
      await work();
      return true;
    } catch (e) {
      toast.error(reqMessage(e, fallback));
      return false;
    }
  });
  return done === true;
}

// ---- Save ----
async function save() {
  if (problem.value) return toast.error(problem.value);
  if (isNew.value) {
    await run(
      "save",
      async () => {
        const created = await polls.createDecision({ kind: form.kind, ...fieldsPayload(form), options: optionsPayload(options.value) });
        toast.success("Draft saved. Add images and files to the options, then open it.");
        await navigateToOrg(base.editor(created.id));
      },
      "Couldn't save the draft"
    );
    return;
  }
  const id = props.decisionId;
  if (isOpen.value) {
    await run(
      "save",
      async () => {
        const answer = await polls.patchDecision(id, openPayload(form, saved.value.form));
        if (answer.extended && answer.recorded) toast.success("Saved. The new deadline is recorded in the Community Ledger.");
        else if (answer.recordError) toast.warning(`Saved, but the ledger did not record the new deadline: ${answer.recordError}`);
        else toast.success("Saved");
        fill((await polls.getDecision(id)).decision);
      },
      "Couldn't save"
    );
    return;
  }
  await run(
    "save",
    async () => {
      await polls.patchDecision(id, fieldsPayload(form));
      await polls.putOptions(id, optionsPayload(options.value));
      fill((await polls.getDecision(id)).decision);
      toast.success("Draft saved");
    },
    "Couldn't save the draft"
  );
}

// ---- Options ----
const addOption = () => {
  if (options.value.length < MAX_OPTIONS) options.value = [...options.value, blankOption()];
};
async function removeOption(index: number) {
  const o = options.value[index];
  if (!o || options.value.length <= MIN_OPTIONS) return;
  const files = o.images.length + o.attachments.length;
  if (files && !(await confirm({ title: `Remove option ${index + 1}?`, body: `Its ${files} file${files === 1 ? "" : "s"} are deleted when you save the draft.`, confirmLabel: "Remove", destructive: true }))) return;
  options.value = options.value.filter((_, i) => i !== index);
}
const optionName = (i: number) => `option ${i + 1}`;

// ---- Files: an image or PDF for a saved option, the cover ----
const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp";
const PDF_ACCEPT = "application/pdf";
const picker = ref<HTMLInputElement | null>(null);
const pick = ref<{ kind: "image" | "attachment" | "cover"; key: string | null } | null>(null);
/** Photos being redrawn to fit before they're sent. */
const preparing = ref(false);
const pickerAccept = computed(() => (pick.value?.kind === "attachment" ? PDF_ACCEPT : IMAGE_ACCEPT));
function choose(kind: "image" | "attachment" | "cover", key: string | null = null) {
  pick.value = { kind, key };
  nextTick(() => picker.value?.click());
}
/** The button whose files are on their way. */
const uploadingTo = (kind: "image" | "attachment" | "cover", key: string | null = null) =>
  saving.is("upload") && pick.value?.kind === kind && pick.value.key === key;
async function onPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  const target = pick.value;
  if (!target || !files.length) return;
  const big = target.kind === "attachment" ? files.find((f) => f.size > MAX_OPTION_ATTACHMENT_BYTES) : undefined;
  if (big) {
    toast.error(`${big.name}: ${FILE_TOO_BIG}`);
    return;
  }
  await run(
    "upload",
    async () => {
      // One upload is one Vercel request: a photo over the 4 MB cap is redrawn
      // to fit first (fitPhoto); a PDF over 4 MB was refused above.
      if (target.kind !== "attachment") {
        preparing.value = true;
        try {
          for (const [i, f] of files.entries()) files[i] = (await fitPhoto(f, { maxBytes: MAX_OPTION_IMAGE_BYTES, types: WEB_PHOTO_TYPES })).file;
        } finally {
          preparing.value = false;
        }
      }
      if (target.kind === "cover") await polls.uploadCover(props.decisionId, files[0]!);
      else for (const f of files) await polls.uploadOptionFile(props.decisionId, target.key!, target.kind, f);
      await refreshFiles();
      toast.success(target.kind === "cover" ? "Cover added" : `${files.length} file${files.length === 1 ? "" : "s"} added`);
    },
    "Couldn't add the file"
  );
}
async function removeFile(key: string, file: DecisionFileOut) {
  await run(
    "file",
    async () => {
      await polls.removeOptionFile(props.decisionId, key, file.id);
      await refreshFiles();
    },
    "Couldn't remove the file"
  );
}
async function removeCover() {
  await run(
    "file",
    async () => {
      await polls.removeCover(props.decisionId);
      await refreshFiles();
    },
    "Couldn't remove the cover"
  );
}

// ---- Delete a draft ----
async function deleteDraft() {
  const files = options.value.reduce((n, o) => n + o.images.length + o.attachments.length, 0) + (decision.value?.cover ? 1 : 0);
  const ok = await confirm({
    title: "Delete this draft?",
    body: `“${form.title || "Untitled"}” is deleted with its options${files ? `, ${files} file${files === 1 ? "" : "s"}` : ""} and its comments. This can't be undone.`,
    confirmLabel: "Delete draft",
    destructive: true,
  });
  if (!ok) return;
  const done = await run("delete", () => polls.deleteDraft(props.decisionId).then(() => undefined), "Couldn't delete the draft");
  if (!done) return;
  toast.success("Draft deleted");
  await navigateToOrg(base.list());
}

// ---- Rules in words, as they are set ----
const ruleWords = computed(() =>
  rulesSentence({ weighting: "unit", quorumPercent: form.quorum, thresholdPercent: form.threshold, thresholdBase: form.threshold_base })
);
const kindItems = [
  { value: "poll", label: "Poll", icon: "lucide:bar-chart-3" },
  { value: "ballot", label: "Ballot", icon: "lucide:vote" },
];
const visibilityItems = [
  { value: "after_vote", label: "After voting" },
  { value: "after_close", label: "When it closes" },
];

// ---- Open ----
const preflight = ref<OpenPreflight | null>(null);
const showOpen = computed({
  get: () => !!preflight.value,
  set: (v) => {
    if (!v) preflight.value = null;
  },
});
async function startOpen() {
  if (dirty.value) return toast.error("Save the draft first.");
  await run(
    "preflight",
    async () => {
      preflight.value = (await polls.openDecision(props.decisionId, false)).preflight;
    },
    "Couldn't check the decision"
  );
}
async function confirmOpen() {
  await run(
    "open",
    async () => {
      const answer = await polls.openDecision(props.decisionId, true);
      if (!answer.opened) {
        preflight.value = answer.preflight;
        throw new Error("It did not open.");
      }
      preflight.value = null;
      const moved = answer.ideasMoved?.length ?? 0;
      toast.success(ballot.value ? "Ballot opened. Owners are told." : "Poll opened. Members are told.", {
        description: moved ? `${moved} ${moved === 1 ? "idea now shows" : "ideas now show"} "Put to a vote".` : undefined,
      });
      await navigateToOrg(base.page(props.decisionId));
    },
    "Couldn't open it",
    opening
  );
}
/** The preflight's refusal, when opening is refused. */
const refusal = computed(() => (preflight.value && !preflight.value.ok && "reason" in preflight.value ? preflight.value : null));
/** A ballot's preflight that would open. */
const ballotPreflight = computed(() => {
  const p = preflight.value;
  return p && p.ok && p.kind === "ballot" && "eligibleUnits" in p ? p : null;
});
const audienceWords: Record<string, string> = { all: "every member", owners: "owners", tenants: "tenants", board_members: "the board" };

const title = computed(() => (isNew.value ? "New decision" : decision.value?.title || "Decision"));
const subtitle = computed(() =>
  isNew.value ? "A draft until you open it." : `${ballot.value ? "Ballot" : "Poll"} · ${isDraft.value ? "Draft" : isOpen.value ? "Open" : "Closed"}`
);
</script>

<template>
  <div :ref="saving.root" class="min-h-screen t-bg">
    <PageContainer class="space-y-6">
      <AppPageHeader :title="title" :description="subtitle" :back-to="buildOrgPath(base.list())" back-label="Decisions">
        <template v-if="loaded && !loadError && !isNew" #actions>
          <AppButton as-child variant="outline">
            <NuxtLink :to="buildOrgPath(base.page(decisionId))" data-testid="decision-preview">
              <Icon name="lucide:eye" class="size-4 mr-1.5" />
              {{ isDraft ? "Preview as a member" : "View" }}
            </NuxtLink>
          </AppButton>
          <AppButton v-if="isDraft" variant="outline" :saving="saving.is('delete')" saving-label="Deleting…" data-testid="decision-delete" @click="deleteDraft">
            <Icon name="lucide:trash-2" class="size-4 mr-1.5" />
            Delete draft
          </AppButton>
          <AppButton v-if="isDraft" :saving="saving.is('preflight')" saving-label="Checking…" :disabled="dirty" data-testid="decision-open" @click="startOpen">
            <Icon name="lucide:send" class="size-4 mr-1.5" />
            Open for votes
          </AppButton>
        </template>
      </AppPageHeader>

      <div v-if="!loaded" class="flex justify-center py-16">
        <span class="spinner-ios" role="status" aria-label="Loading decision" />
      </div>

      <div v-else-if="loadError" class="ios-card">
        <AppEmptyState icon="lucide:vote" title="Decision not available" :description="loadError" size="sm">
          <template #actions>
            <AppButton as-child variant="outline">
              <NuxtLink :to="buildOrgPath(base.list())">Back to decisions</NuxtLink>
            </AppButton>
          </template>
        </AppEmptyState>
      </div>

      <div v-else-if="isClosed" class="ios-card">
        <AppEmptyState icon="lucide:lock" title="This decision is closed" description="Its result is the community's record and does not change. To ask again, start a new decision." size="sm">
          <template #actions>
            <AppButton as-child>
              <NuxtLink :to="buildOrgPath(base.page(decisionId))">See the result</NuxtLink>
            </AppButton>
          </template>
        </AppEmptyState>
      </div>

      <AppDeskOnly
        v-else-if="phone"
        :label="isNew ? 'Write this decision on a computer' : 'Edit this decision on a computer'"
        hint="Open it on a computer to change the question, the options and the rules."
      >
        <section v-if="!isNew" class="ios-card p-4 space-y-3" data-testid="decision-phone-view">
          <p v-if="form.description" class="type-meta">{{ form.description }}</p>
          <ol class="space-y-1">
            <li v-for="(o, i) in options" :key="o.uid" class="type-card t-text">{{ i + 1 }}. {{ o.label || "Untitled option" }}</li>
          </ol>
          <p class="type-meta">{{ ballot ? ruleWords : `Asked of ${audienceWords[form.target_audience] ?? "members"}` }}</p>
          <form v-if="isOpen" class="space-y-2" data-testid="decision-phone-extend" @submit.prevent="save">
            <label for="decision-phone-closes" class="type-meta block">Deadline (later only)</label>
            <DateTimeInput id="decision-phone-closes" v-model="form.closes" />
            <AppButton type="submit" size="sm" :saving="saving.is('save')" :disabled="!dirty">
              Extend the deadline
            </AppButton>
          </form>
          <p v-else-if="form.closes" class="type-meta">Closes {{ new Date(form.closes).toLocaleString() }}</p>
        </section>
      </AppDeskOnly>

      <form v-else id="decision-form" class="space-y-6" @submit.prevent="save">
        <p v-if="isOpen" class="ios-card p-4 text-sm t-text-secondary" role="status">
          <Icon name="lucide:lock" class="size-4 mr-1 align-[-3px]" aria-hidden="true" />
          Open for votes: only the summary, the write-up and a later deadline can change.
          The options are locked, because votes were cast against what they said.
        </p>

        <!-- The question -->
        <section class="ios-card p-4 sm:p-5 space-y-4" aria-labelledby="decision-question">
          <h2 id="decision-question" class="type-card t-text">The question</h2>
          <div v-if="isNew">
            <p class="block text-sm font-medium t-text-secondary mb-1.5">Kind</p>
            <AppSegmentedControl v-model="form.kind" :items="kindItems" label="Kind of decision" fill />
            <p class="mt-1.5 text-sm t-text-muted">
              {{
                ballot
                  ? "A ballot: one vote per unit, cast by any current owner or a representative allowed to vote. Counts stay hidden until it closes, and the result is recorded in the Community Ledger."
                  : "A poll: one vote per member, to hear the community's view."
              }}
              The kind cannot change once the draft is saved.
            </p>
          </div>
          <div>
            <label for="decision-title" class="block text-sm font-medium t-text-secondary mb-1.5">Question</label>
            <AppInput id="decision-title" v-model="form.title" :maxlength="MAX_TITLE_LENGTH" :disabled="isOpen" placeholder="e.g. Which elevator interior should we install?" />
          </div>
          <div>
            <label for="decision-summary" class="block text-sm font-medium t-text-secondary mb-1.5">Summary (optional)</label>
            <AppTextarea id="decision-summary" v-model="form.description" rows="2" :maxlength="MAX_DESCRIPTION_LENGTH" placeholder="One or two lines, shown on the list" />
          </div>
          <div>
            <p class="block text-sm font-medium t-text-secondary mb-1.5">The case (optional)</p>
            <div class="rounded-xl border t-border overflow-hidden">
              <TiptapEditor v-model="form.body" placeholder="Why the community is asked, what each option means, what happens next…" />
            </div>
          </div>
          <div v-if="!isNew">
            <p class="block text-sm font-medium t-text-secondary mb-1.5">Cover image (optional)</p>
            <div v-if="decision?.cover" class="flex items-center gap-3">
              <img :src="`${decision.cover.url}?width=320&height=120&fit=cover`" alt="" class="h-16 w-40 rounded-lg object-cover" />
              <AppButton v-if="isDraft" type="button" variant="outline" size="sm" @click="removeCover">
                <Icon name="lucide:trash-2" class="size-4 mr-1.5 text-destructive" />
                Remove cover
              </AppButton>
            </div>
            <AppButton v-else-if="isDraft" type="button" variant="outline" size="sm" :saving="uploadingTo('cover')" saving-label="Uploading…" data-testid="decision-cover" @click="choose('cover')">
              <Icon name="lucide:image-plus" class="size-4 mr-1.5" />
              Add a cover
            </AppButton>
            <p v-else class="text-sm t-text-muted">None.</p>
          </div>
        </section>

        <!-- The options -->
        <section class="space-y-3" aria-labelledby="decision-options-heading">
          <div>
            <h2 id="decision-options-heading" class="type-section t-text">Options</h2>
            <p class="text-sm t-text-muted">
              {{ MIN_OPTIONS }} to {{ MAX_OPTIONS }} options. Images (JPEG, PNG or WebP, up to 4 MB; a larger photo is made smaller) and PDFs (up to 4 MB) are added once the draft is saved.
              <template v-if="isDraft && options.length > 1">Drag to reorder.</template>
            </p>
            <p v-if="preparing" class="text-sm t-text-muted" role="status" data-testid="decision-photo-preparing">{{ PREPARING_PHOTO }}</p>
          </div>

          <AppSortable
            v-model="options"
            item-key="uid"
            label="option"
            :item-name="() => 'option'"
            handle=".option-grip"
            :disabled="!isDraft"
            :undo="false"
            class="space-y-3"
            data-testid="decision-option-list"
          >
            <template #item="{ element, index, count, moveTo }">
              <div class="ios-card p-4 sm:p-5 space-y-3" :data-option-key="element.key ?? ''">
                <div class="flex items-center gap-2">
                  <Icon v-if="isDraft" name="lucide:grip-vertical" class="option-grip size-4 t-text-muted" aria-hidden="true" />
                  <p class="type-label t-text-muted flex-1">Option {{ index + 1 }}</p>
                  <template v-if="isDraft">
                    <AppButton type="button" size="icon" variant="ghost" class="size-8" :disabled="index === 0" :aria-label="`Move ${optionName(index)} up`" @click="moveTo(index - 1)">
                      <Icon name="lucide:chevron-up" class="size-4" />
                    </AppButton>
                    <AppButton type="button" size="icon" variant="ghost" class="size-8" :disabled="index === count - 1" :aria-label="`Move ${optionName(index)} down`" @click="moveTo(index + 1)">
                      <Icon name="lucide:chevron-down" class="size-4" />
                    </AppButton>
                    <AppButton type="button" size="icon" variant="ghost" class="size-8" :disabled="count <= MIN_OPTIONS" :aria-label="`Remove ${optionName(index)}`" @click="removeOption(index)">
                      <Icon name="lucide:trash-2" class="size-4 text-destructive" />
                    </AppButton>
                  </template>
                </div>

                <div>
                  <label :for="`opt-label-${element.uid}`" class="block text-sm font-medium t-text-secondary mb-1.5">Label</label>
                  <AppInput :id="`opt-label-${element.uid}`" v-model="element.label" :maxlength="MAX_OPTION_LABEL_LENGTH" :disabled="!isDraft" :data-testid="`option-label-${index}`" />
                </div>
                <div>
                  <label :for="`opt-summary-${element.uid}`" class="block text-sm font-medium t-text-secondary mb-1.5">Summary (optional)</label>
                  <AppTextarea :id="`opt-summary-${element.uid}`" v-model="element.summary" rows="2" :maxlength="MAX_OPTION_SUMMARY_LENGTH" :disabled="!isDraft" />
                </div>
                <div class="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label :for="`opt-tags-${element.uid}`" class="block text-sm font-medium t-text-secondary mb-1.5">Tags (comma-separated)</label>
                    <AppInput :id="`opt-tags-${element.uid}`" v-model="element.tags" :disabled="!isDraft" placeholder="Dark, Low upkeep" />
                  </div>
                  <div>
                    <label :for="`opt-cost-${element.uid}`" class="block text-sm font-medium t-text-secondary mb-1.5">Cost ($, optional)</label>
                    <AppInput :id="`opt-cost-${element.uid}`" v-model="element.cost" inputmode="decimal" :disabled="!isDraft" placeholder="12500" />
                  </div>
                  <div>
                    <label :for="`opt-note-${element.uid}`" class="block text-sm font-medium t-text-secondary mb-1.5">Cost note</label>
                    <AppInput :id="`opt-note-${element.uid}`" v-model="element.cost_note" :maxlength="MAX_COST_NOTE_LENGTH" :disabled="!isDraft" placeholder="per unit, one-time" />
                  </div>
                </div>

                <!-- Files -->
                <div class="border-t t-border pt-3 space-y-2">
                  <div v-if="element.images.length" class="flex flex-wrap gap-2">
                    <div v-for="img in element.images" :key="img.id" class="relative">
                      <img :src="`${img.url}?width=192&height=128&fit=cover`" :alt="img.title || ''" class="h-16 w-24 rounded-lg object-cover" />
                      <AppButton
                        v-if="isDraft && element.key"
                        type="button"
                        size="icon"
                        variant="outline"
                        class="absolute -right-2 -top-2 size-6 rounded-full"
                        :aria-label="`Remove image ${img.filename || ''} from ${optionName(index)}`"
                        @click="removeFile(element.key, img)"
                      >
                        <Icon name="lucide:x" class="size-3" />
                      </AppButton>
                    </div>
                  </div>
                  <ul v-if="element.attachments.length" class="space-y-1">
                    <li v-for="file in element.attachments" :key="file.id" class="flex items-center gap-2 text-sm">
                      <Icon name="lucide:file-text" class="size-4 t-text-muted" aria-hidden="true" />
                      <a :href="file.url" target="_blank" rel="noopener" class="t-accent-app underline truncate">{{ file.title || file.filename }}</a>
                      <AppButton v-if="isDraft && element.key" type="button" size="icon" variant="ghost" class="size-7" :aria-label="`Remove ${file.filename || 'attachment'} from ${optionName(index)}`" @click="removeFile(element.key, file)">
                        <Icon name="lucide:x" class="size-3.5" />
                      </AppButton>
                    </li>
                  </ul>
                  <div v-if="isDraft" class="flex flex-wrap items-center gap-2">
                    <template v-if="element.key && !isNew">
                      <AppButton type="button" variant="outline" size="sm" :saving="uploadingTo('image', element.key)" saving-label="Uploading…" :disabled="element.images.length >= MAX_OPTION_IMAGES" :data-testid="`option-image-${index}`" @click="choose('image', element.key)">
                        <Icon name="lucide:image-plus" class="size-4 mr-1.5" />
                        Add images
                      </AppButton>
                      <AppButton type="button" variant="outline" size="sm" :saving="uploadingTo('attachment', element.key)" saving-label="Uploading…" :disabled="element.attachments.length >= MAX_OPTION_ATTACHMENTS" @click="choose('attachment', element.key)">
                        <Icon name="lucide:file-plus" class="size-4 mr-1.5" />
                        Add a PDF
                      </AppButton>
                    </template>
                    <p v-else class="text-xs t-text-muted">Save the draft to add images and PDFs to this option.</p>
                  </div>
                </div>
              </div>
            </template>
          </AppSortable>

          <AppButton v-if="isDraft && options.length < MAX_OPTIONS" type="button" variant="outline" data-testid="decision-add-option" @click="addOption">
            <Icon name="lucide:plus" class="size-4 mr-1.5" />
            Add option
          </AppButton>
        </section>

        <!-- Who and when -->
        <section class="ios-card p-4 sm:p-5 space-y-4" aria-labelledby="decision-rules-heading">
          <h2 id="decision-rules-heading" class="type-card t-text">Who votes, and when</h2>
          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label for="decision-closes" class="block text-sm font-medium t-text-secondary mb-1.5">Deadline{{ isOpen ? " (later only)" : " (optional)" }}</label>
              <DateTimeInput id="decision-closes" v-model="form.closes" />
              <p class="mt-1 text-xs t-text-muted">
                {{ isOpen ? "A deadline only moves later. On a ballot the move is recorded in the Community Ledger." : "Voting closes itself at the deadline, and the result is recorded." }}
              </p>
            </div>
            <div v-if="!ballot">
              <label for="decision-audience" class="block text-sm font-medium t-text-secondary mb-1.5">Who is asked</label>
              <select id="decision-audience" v-model="form.target_audience" :disabled="!isDraft" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
                <option value="all">Everyone</option>
                <option value="owners">Owners</option>
                <option value="tenants">Tenants</option>
                <option value="board_members">Board members</option>
              </select>
            </div>
            <p v-else class="text-sm t-text-secondary self-end">Asked of: every current owner. A ballot is one vote per unit, on the units active when it opens.</p>
          </div>

          <template v-if="!ballot">
            <div>
              <p class="block text-sm font-medium t-text-secondary mb-1.5">Show the counts to members</p>
              <AppSegmentedControl v-model="form.results_visibility" :items="visibilityItems" label="When results show" size="sm" :class="{ 'pointer-events-none opacity-60': !isDraft }" />
            </div>
            <div class="flex items-start justify-between gap-4">
              <label for="decision-multiple" class="text-sm t-text">Members may choose more than one option</label>
              <AppSwitch id="decision-multiple" v-model="form.allow_multiple" :disabled="!isDraft" />
            </div>
          </template>
          <template v-else>
            <div class="grid gap-4 sm:grid-cols-3">
              <div>
                <label for="decision-quorum" class="block text-sm font-medium t-text-secondary mb-1.5">Quorum (%)</label>
                <AppInput id="decision-quorum" v-model="form.quorum" inputmode="decimal" :disabled="!isDraft" placeholder="None" />
              </div>
              <div>
                <label for="decision-threshold" class="block text-sm font-medium t-text-secondary mb-1.5">Pass mark (%, 50–100)</label>
                <AppInput id="decision-threshold" v-model="form.threshold" inputmode="decimal" :disabled="!isDraft" placeholder="Most votes wins" />
              </div>
              <div>
                <label for="decision-base" class="block text-sm font-medium t-text-secondary mb-1.5">Pass mark is a share of</label>
                <select id="decision-base" v-model="form.threshold_base" :disabled="!isDraft || !form.threshold" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
                  <option value="votes_cast">the votes cast</option>
                  <option value="eligible">the whole eligible vote</option>
                </select>
              </div>
            </div>
            <p class="text-sm t-text" data-testid="decision-rule-words">{{ ruleWords }}</p>
            <p class="text-xs t-text-muted">Quorum counts every active unit. If every unit has a voting weight (Units page), shares are of the weight rather than the unit count.</p>
          </template>
          <div class="flex items-start justify-between gap-4">
            <label for="decision-anon" class="text-sm t-text">Anonymous: never show who took part</label>
            <AppSwitch id="decision-anon" v-model="form.is_anonymous" :disabled="!isDraft" />
          </div>
        </section>

        <div class="flex flex-wrap items-center justify-end gap-3 border-t t-border pt-4">
          <p v-if="problem && isDraft" class="text-sm t-text-muted mr-auto">{{ problem }}</p>
          <p v-else-if="dirty" class="text-sm t-text-muted mr-auto">Unsaved changes.</p>
          <AppButton type="submit" :saving="saving.is('save')" :disabled="(!dirty && !isNew) || !!problem" data-testid="decision-save">
            {{ isNew ? "Save draft" : isOpen ? "Save changes" : "Save draft" }}
          </AppButton>
        </div>
      </form>

      <input ref="picker" type="file" class="sr-only" :accept="pickerAccept" :multiple="pick?.kind !== 'cover'" tabindex="-1" aria-hidden="true" data-testid="decision-file-input" @change="onPicked" />
    </PageContainer>

    <AppBottomSheet v-model:open="showOpen" :title="ballot ? 'Open this ballot?' : 'Open this poll?'" description="Check what opening fixes before it is put to the community." size="md">
      <div v-if="preflight" :ref="opening.root" class="space-y-3 py-2 text-sm" data-testid="decision-preflight">
        <template v-if="refusal">
          <p class="text-destructive" role="alert">{{ refusal.sentence }}</p>
          <p v-if="refusal.units.length" class="t-text-secondary">Units: {{ refusal.units.map((u) => u.unitNumber ?? "—").join(", ") }}</p>
          <p v-if="refusal.reason === 'partial' || refusal.reason === 'invalid'" class="t-text-muted">
            Set them on the <NuxtLink :to="buildOrgPath('/admin/units')" class="t-accent-app underline">Units</NuxtLink> page.
          </p>
        </template>
        <template v-else-if="!ballotPreflight">
          <p class="t-text">{{ (preflight as { options: number }).options }} options, put to {{ audienceWords[form.target_audience] ?? "members" }}.</p>
          <p class="t-text-muted">Members it is put to are told, and can vote until {{ form.closes ? "the deadline" : "you close it" }}.</p>
        </template>
        <template v-else-if="ballotPreflight">
          <ul class="space-y-2">
            <li class="flex gap-2"><Icon name="lucide:home" class="size-4 mt-0.5 t-text-muted shrink-0" aria-hidden="true" /><span>{{ ballotPreflight.eligibleUnits }} units on the list, frozen when it opens.</span></li>
            <li class="flex gap-2"><Icon name="lucide:scale" class="size-4 mt-0.5 t-text-muted shrink-0" aria-hidden="true" /><span>{{ ballotPreflight.weightingSentence }}</span></li>
            <li v-if="ballotPreflight.totalWarning" class="flex gap-2 text-warning"><Icon name="lucide:alert-triangle" class="size-4 mt-0.5 shrink-0" aria-hidden="true" /><span>{{ ballotPreflight.totalWarning }}. Quorum and pass mark are shares of that total.</span></li>
            <li v-if="ballotPreflight.ownerWarning" class="flex gap-2 text-warning">
              <Icon name="lucide:alert-triangle" class="size-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{{ ballotPreflight.ownerWarning }} ({{ ballotPreflight.unitsWithoutOwner.map((u) => u.unitNumber ?? "—").join(", ") }})</span>
            </li>
            <li class="flex gap-2"><Icon name="lucide:gavel" class="size-4 mt-0.5 t-text-muted shrink-0" aria-hidden="true" /><span>{{ ballotPreflight.rulesSentence }}</span></li>
            <li class="flex gap-2"><Icon name="lucide:list" class="size-4 mt-0.5 t-text-muted shrink-0" aria-hidden="true" /><span>{{ ballotPreflight.options }} options, locked once it opens.</span></li>
          </ul>
          <p class="t-text-muted">Owners are told it is open. Counts stay hidden from everyone until it closes; a closed ballot cannot be reopened.</p>
        </template>
      </div>
      <template #footer>
        <AppButton type="button" variant="outline" @click="showOpen = false">Cancel</AppButton>
        <AppButton type="button" :saving="opening.is('open')" saving-label="Opening…" :disabled="!preflight?.ok" data-testid="decision-open-confirm" @click="confirmOpen">
          {{ ballot ? "Open ballot" : "Open poll" }}
        </AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
.option-grip {
  cursor: grab;
}
</style>
