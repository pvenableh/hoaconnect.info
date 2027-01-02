<!--
  MovePhaseSheet — put one project inside another (docs/plan-nested-projects.md).
  `in`: choose a project to become a phase of this one. `into`: choose the
  project this one becomes a phase of. Nothing on either is changed or lost, and
  a phase can be moved out again.
-->
<script setup lang="ts">
import type { ProjectRow } from "#core/app/composables/useProjects";
import { useProjects } from "#core/app/composables/useProjects";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ open: boolean; mode: "in" | "into"; project: ProjectRow }>();
const emit = defineEmits<{ "update:open": [open: boolean]; moved: [] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const { list, update } = useProjects();
const saving = useSaving();
const picked = ref("");
const rows = ref<ProjectRow[] | null>(null);
const problem = ref("");

watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    picked.value = "";
    rows.value = null;
    problem.value = "";
    try {
      rows.value = await list({ parent: "none" });
    } catch (e) {
      problem.value = failureReason(e, "The projects didn't load. Close this and try again.");
    }
  }
);

/** One with phases of its own cannot become a phase. */
const options = computed(() =>
  (rows.value ?? [])
    .filter((p) => p.id !== props.project.id && p.status !== "archived" && (props.mode === "into" || !p.children?.length))
    .map((p) => ({ value: p.id, label: p.title || "Untitled project" }))
);
const name = computed(() => options.value.find((o) => o.value === picked.value)?.label);
const phase = computed(() => (props.mode === "in" ? name.value : props.project.title));
const whole = computed(() => (props.mode === "in" ? props.project.title : name.value));

async function move() {
  if (!picked.value) return;
  await saving.run(async () => {
    try {
      await (props.mode === "in" ? update(picked.value, { parent_project: props.project.id }) : update(props.project.id, { parent_project: picked.value }));
    } catch {
      return; // update() said why
    }
    isOpen.value = false;
    emit("moved");
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" :title="mode === 'in' ? 'Move a Project In' : 'Make It a Phase'" size="sm">
    <form id="move-phase-form" :ref="saving.root" class="grid gap-4 py-4" @submit.prevent="move">
      <p v-if="problem" role="alert" class="text-sm text-destructive">{{ problem }}</p>
      <div v-else-if="!rows" class="flex justify-center py-6"><div class="spinner-ios" /></div>
      <p v-else-if="!options.length" class="text-sm t-text-muted">There is no other project to choose.</p>
      <div v-else class="grid gap-1.5">
        <Label for="move-phase">{{ mode === "in" ? "Project" : "Phase of" }}</Label>
        <AppCombobox id="move-phase" v-model="picked" :options="options" class="w-full" placeholder="Choose a project" empty-text="No project matches." />
      </div>
      <p v-if="name" class="type-meta t-text-muted" data-testid="move-explain">
        {{ phase }} becomes a phase of {{ whole }}, and its costs count in that total. It keeps its steps, payments, files and who can see it. You can move it out again.
      </p>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="move-phase-form" :saving="saving.is()" saving-label="Moving…" :disabled="!picked">{{ mode === "in" ? "Move In" : "Make It a Phase" }}</AppButton>
    </template>
  </AppBottomSheet>
</template>
