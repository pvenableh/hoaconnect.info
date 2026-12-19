<!--
  DecisionsProjectHandoffSheet — start the project of an approved decision
  (docs/spec-decision-track.md, slice 1: "The sheet shows all of it before
  anything is created").

  Every line the project takes from the decision is shown as a field to
  correct: its title, its description, its budget, and the chosen option's
  files, each ticked. Nothing is made until "Start the project"; then the page
  goes to the new project. A file that did not copy is named.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { ProjectHandoffFile } from "#core/app/composables/useBoardApprovals";
import { MAX_PROJECT_TITLE_LENGTH } from "#core/shared/track/handoff";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ open: boolean; approvalId: string }>();
const emit = defineEmits<{ "update:open": [value: boolean]; started: [projectId: string] }>();

const api = useBoardApprovals();
const { navigateToOrg } = useOrgNavigation();
const saving = useSaving();

const loading = ref(false);
const loadError = ref<string | null>(null);
const files = ref<ProjectHandoffFile[]>([]);
const form = reactive({ title: "", description: "", budget: "", fileIds: [] as string[] });

async function load() {
  loading.value = true;
  loadError.value = null;
  try {
    const answer = await api.projectDraft(props.approvalId);
    form.title = answer.draft.title ?? "";
    form.description = answer.draft.description ?? "";
    form.budget = answer.draft.budget_amount === null || answer.draft.budget_amount === undefined ? "" : String(answer.draft.budget_amount);
    files.value = answer.files ?? [];
    form.fileIds = files.value.map((f) => f.id);
  } catch (e: any) {
    loadError.value = failureReason(e, "Couldn't read what the project would take. Close this and try again.");
  } finally {
    loading.value = false;
  }
}
// On open only: a reread while open would throw away what was typed.
watch(
  () => props.open,
  (open) => {
    if (open) void load();
  },
  { immediate: true }
);

const budgetValue = computed<number | null>(() => {
  const s = String(form.budget ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
});
const budgetOk = computed(() => budgetValue.value === null || (!Number.isNaN(budgetValue.value) && budgetValue.value >= 0));
const titleOk = computed(() => !!form.title.trim() && form.title.trim().length <= MAX_PROJECT_TITLE_LENGTH);
const valid = computed(() => !loading.value && !loadError.value && titleOk.value && budgetOk.value);

function setFile(id: string, on: boolean | "indeterminate") {
  const rest = form.fileIds.filter((x) => x !== id);
  form.fileIds = on === true ? [...rest, id] : rest;
}
const fileIcon = (f: ProjectHandoffFile) => (f.kind === "image" ? "lucide:image" : "lucide:file-text");

const startError = ref<string | null>(null);
async function start() {
  if (!valid.value || saving.active.value) return;
  startError.value = null;
  await saving.run("start", async () => {
    try {
      const answer = await api.startProject(props.approvalId, {
        title: form.title.trim(),
        description: form.description.trim() || null,
        budget_amount: budgetValue.value,
        fileIds: form.fileIds,
      });
      const failed = answer.files?.failed ?? [];
      if (failed.length) {
        toast.warning(
          `The project was started, but ${failed.length === 1 ? "one file" : `${failed.length} files`} didn't copy: ${failed.join(", ")}. Add ${failed.length === 1 ? "it" : "them"} on the project page.`
        );
      } else toast.success("Project started");
      emit("started", answer.projectId);
      emit("update:open", false);
      await navigateToOrg(`/projects/${answer.projectId}`);
    } catch (e: any) {
      startError.value = failureReason(e, "Couldn't start the project. Try again.");
    }
  });
}
</script>

<template>
  <AppBottomSheet :open="open" title="Start the project" description="This is what the project takes from the decision. Change anything before it is made." @update:open="emit('update:open', $event)">
    <div v-if="loading" class="flex justify-center py-10">
      <span class="spinner-ios" role="status" aria-label="Reading what the project takes" />
    </div>
    <p v-else-if="loadError" class="text-sm text-destructive py-2" role="alert" data-testid="handoff-load-error">{{ loadError }}</p>
    <form v-else :ref="saving.root" class="space-y-4 py-2" data-testid="handoff-form" @submit.prevent="start">
      <div>
        <label for="handoff-title" class="block text-sm font-medium t-text-secondary mb-1">Project title</label>
        <AppInput id="handoff-title" v-model="form.title" required :maxlength="MAX_PROJECT_TITLE_LENGTH" data-testid="handoff-title" />
      </div>

      <div>
        <label for="handoff-description" class="block text-sm font-medium t-text-secondary mb-1">Description</label>
        <AppTextarea id="handoff-description" v-model="form.description" rows="5" data-testid="handoff-description" />
        <p class="type-meta mt-1">From the option's summary and the decision. Members can read it.</p>
      </div>

      <div>
        <label for="handoff-budget" class="block text-sm font-medium t-text-secondary mb-1">Budget, in dollars (optional)</label>
        <AppInput id="handoff-budget" v-model="form.budget" type="number" min="0" step="0.01" inputmode="decimal" data-testid="handoff-budget" />
        <p v-if="!budgetOk" class="text-sm text-destructive mt-1" role="alert">A budget is an amount of zero or more.</p>
        <p v-else class="type-meta mt-1">From the option's cost. Change it if the board approved a different amount.</p>
      </div>

      <fieldset v-if="files.length" class="space-y-2" data-testid="handoff-files">
        <legend class="block text-sm font-medium t-text-secondary mb-1">Files copied to the project</legend>
        <label v-for="f in files" :key="f.id" class="flex items-center gap-2 text-sm t-text" :data-testid="`handoff-file-${f.id}`">
          <Checkbox :model-value="form.fileIds.includes(f.id)" @update:model-value="setFile(f.id, $event)" />
          <Icon :name="fileIcon(f)" class="size-4 t-text-muted shrink-0" aria-hidden="true" />
          <span class="min-w-0 truncate">{{ f.name }}</span>
        </label>
        <p class="type-meta">Copies, so the project keeps them if the decision is ever removed.</p>
      </fieldset>
      <p v-else class="type-meta">The option has no pictures or files to copy.</p>

      <p class="type-meta">The project starts in Planning, and members can see it.</p>
      <p v-if="startError" class="text-sm text-destructive" role="alert">{{ startError }}</p>

      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" size="sm" @click="emit('update:open', false)">Cancel</AppButton>
        <AppButton type="submit" size="sm" :saving="saving.is('start')" :disabled="!valid" data-testid="handoff-start">Start the project</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
