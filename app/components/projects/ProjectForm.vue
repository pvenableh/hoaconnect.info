<!--
  ProjectForm — create / edit a project, or a phase of `parentProject`, which
  starts with that project's team and who can see it. Teams come from useTeams. Budget +
  member-visibility are board-only fields.
-->
<script setup lang="ts">
import type { ProjectRow } from "#core/app/composables/useProjects";
import { useProjects } from "#core/app/composables/useProjects";
import { finishQuestion } from "#core/shared/projects/phases";

const props = defineProps<{
  project?: ProjectRow | null;
  /** The project this is, or will be, a phase of. */
  parentProject?: ProjectRow | null;
  parentEvent?: string | null;
}>();

const emit = defineEmits<{
  (e: "saved", project: ProjectRow): void;
  (e: "cancel"): void;
}>();

const { create, update } = useProjects();
const { listAllTeams } = useTeams();

const { confirm } = useConfirm();

const isEdit = computed(() => !!props.project?.id);
const saving = useSaving();

const teamOf = (p?: ProjectRow | null) => (typeof p?.team === "object" ? p?.team?.id : p?.team) || "";
const word = computed(() => (props.parentProject ? "phase" : "project"));
const hasPhases = computed(() => !!props.project?.children?.length);

const form = reactive({
  title: props.project?.title || "",
  description: props.project?.description || "",
  status: (props.project?.status as string) || "planning",
  team: teamOf(props.project ?? props.parentProject),
  start_date: props.project?.start_date || "",
  due_date: props.project?.due_date || "",
  completion_date: props.project?.completion_date || "",
  member_visible: (props.project ?? props.parentProject)?.member_visible ?? false,
  budget_amount: props.project?.budget_amount != null ? String(props.project.budget_amount) : "",
  color: props.project?.color || "",
});

const teams = ref<{ id: string; name: string }[]>([]);
onMounted(async () => {
  try {
    teams.value = (await listAllTeams()) as any;
  } catch {
    /* teams optional */
  }
});

const STATUS_OPTS = [
  { value: "planning", label: "Planning" },
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On Hold" },
  { value: "completed", label: "Completed" },
];

async function submit() {
  if (!form.title.trim()) return;
  const ask = form.status === "completed" && props.project?.status !== "completed" ? finishQuestion(props.project?.children) : null;
  if (ask && !(await confirm({ ...ask, confirmLabel: "Finish Project" }))) return;
  await saving.run(async () => {
    const payload: any = {
      title: form.title.trim(),
      description: form.description || null,
      status: form.status,
      team: form.team || null,
      start_date: form.start_date || null,
      due_date: form.due_date || null,
      member_visible: form.member_visible,
      budget_amount: form.budget_amount ? Number(form.budget_amount) : null,
      color: form.color || null,
    };
    // Blank: the server writes today for a project just completed.
    if (form.status === "completed" && form.completion_date) payload.completion_date = form.completion_date;
    if (!isEdit.value && props.parentProject) payload.parent_project = props.parentProject.id;
    if (props.parentEvent) payload.parent_event = props.parentEvent;

    const saved = isEdit.value
      ? await update(props.project!.id, payload)
      : await create(payload);
    emit("saved", saved as ProjectRow);
  });
}
</script>

<template>
  <form :ref="saving.root" class="space-y-4" @submit.prevent="submit">
    <div>
      <label class="block text-sm font-medium t-text-secondary mb-1">Title</label>
      <input
        v-model="form.title"
        type="text"
        required
        :placeholder="parentProject ? 'e.g. Windows and doors' : 'e.g. Lobby Renovation'"
        class="t-input w-full rounded-xl px-3 py-2"
      />
    </div>

    <div>
      <label class="block text-sm font-medium t-text-secondary mb-1">Description</label>
      <textarea
        v-model="form.description"
        rows="3"
        :placeholder="`What is this ${word} about?`"
        class="t-input w-full rounded-xl px-3 py-2 resize-none"
      />
    </div>

    <div class="grid grid-cols-2 gap-3">
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1">Status</label>
        <select v-model="form.status" class="t-input w-full rounded-xl px-3 py-2">
          <option v-for="o in STATUS_OPTS" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </div>
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1">Committee / Team</label>
        <select v-model="form.team" class="t-input w-full rounded-xl px-3 py-2">
          <option value="">— None —</option>
          <option v-for="t in teams" :key="t.id" :value="t.id">{{ t.name }}</option>
        </select>
      </div>
    </div>

    <div class="grid grid-cols-2 gap-3">
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1">Start date</label>
        <DateInput v-model="form.start_date" class="w-full" />
      </div>
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1">Due date</label>
        <DateInput v-model="form.due_date" class="w-full" />
      </div>
    </div>

    <div v-if="form.status === 'completed'">
      <label class="block text-sm font-medium t-text-secondary mb-1">Finished on</label>
      <DateInput v-model="form.completion_date" class="w-full" aria-label="Finished on" />
    </div>

    <div class="grid grid-cols-2 gap-3">
      <div>
        <label for="project-budget" class="block text-sm font-medium t-text-secondary mb-1">{{ hasPhases ? "Budget for shared costs" : "Budget (optional)" }}</label>
        <input id="project-budget" v-model="form.budget_amount" type="number" min="0" step="0.01" placeholder="0.00" class="t-input w-full rounded-xl px-3 py-2" />
        <p v-if="hasPhases" class="mt-1 text-xs t-text-muted">What no phase covers, such as permits or an engineer. Each phase's own budget is added to it.</p>
      </div>
      <div class="flex pb-1" :class="hasPhases ? 'items-start pt-8' : 'items-end'">
        <label class="flex items-center gap-2 cursor-pointer">
          <input v-model="form.member_visible" type="checkbox" class="rounded" />
          <span class="text-sm t-text-secondary">Visible to residents</span>
        </label>
      </div>
    </div>

    <div class="flex items-center justify-end gap-2 pt-2">
      <AppButton type="button" variant="outline" @click="emit('cancel')">Cancel</AppButton>
      <AppButton type="submit" :saving="saving.is()" :disabled="!form.title.trim()">
        {{ isEdit ? "Save changes" : `Create ${word}` }}
      </AppButton>
    </div>
  </form>
</template>
