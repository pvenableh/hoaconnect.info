<!-- PaperProject: screen 3 of the paper wizard. A new project, a phase of one, or only the paper on one that exists. -->
<script setup lang="ts">
import type { PaperWizard, ProjectChoice, ProjectMode } from "./paper-wizard";
import { dollars } from "./dollars";

const props = defineProps<{
  wizard: PaperWizard;
  /** Projects this person may add to; null while they load. */
  projects: readonly ProjectChoice[] | null;
  projectsFailed?: boolean;
  people: ReadonlyArray<{ id: string; name: string }>;
  /** A lead's own teams; empty for anyone who may use any project. */
  teams: ReadonlyArray<{ id: string; name: string }>;
}>();
const emit = defineEmits<{ reload: [] }>();

const selectClass = "flex h-[44px] w-full min-w-0 rounded-md border bg-transparent px-3 text-sm sm:h-10";
const MODES: ReadonlyArray<{ value: ProjectMode; label: string; hint: string }> = [
  { value: "new", label: "A new project", hint: "It gets a page of its own." },
  { value: "phase", label: "A phase of a project", hint: "Its costs count in that project's total." },
  { value: "paper", label: "Just this paper, on a project", hint: "The paper and its dates join the project." },
];
/** The one it was opened from is offered even before the list has loaded. */
const choices = computed(() => {
  const listed = (props.projects ?? []).filter((p) => props.wizard.mode === "paper" || !p.parent);
  const now = props.wizard.target;
  return now && !listed.some((p) => p.id === now.id) ? [now, ...listed] : listed;
});
function pick(id: string) {
  props.wizard.setTarget(choices.value.find((p) => p.id === id) ?? null);
}
const contract = computed(() => props.wizard.plan.record.kind === "contract");
const price = computed(() => props.wizard.plan.project.budget);
const budgetNote = computed(() => {
  const { amount, amountPer } = props.wizard.plan.record;
  if (amount === null) return "The paper's price, once there is one.";
  return amountPer === "once" ? "The paper's price. Change it if the board set another." : "The price repeats, so it is not filled in as the budget.";
});
</script>

<template>
  <div class="grid gap-6 text-sm t-text" data-testid="paper-project">
    <fieldset class="grid gap-1">
      <legend class="type-card mb-1">Where does it go?</legend>
      <label v-for="m in MODES" :key="m.value" class="flex min-h-[44px] cursor-pointer items-start gap-3 py-1.5">
        <input type="radio" name="pw-mode" class="mt-1 size-4 shrink-0 accent-[var(--theme-accent-primary)]" :value="m.value" :checked="wizard.mode === m.value" :data-testid="`paper-mode-${m.value}`" @change="wizard.setMode(m.value)">
        <span><span class="block">{{ m.label }}</span><span class="type-meta block">{{ m.hint }}</span></span>
      </label>
    </fieldset>

    <div v-if="wizard.mode !== 'new'" class="grid gap-1.5">
      <Label for="pw-target">Which project</Label>
      <select id="pw-target" :value="wizard.target?.id ?? ''" :class="selectClass" data-testid="paper-target" @change="pick(($event.target as HTMLSelectElement).value)">
        <option value="" disabled>{{ projects === null && !projectsFailed ? "Loading projects…" : "Choose a project" }}</option>
        <option v-for="p in choices" :key="p.id" :value="p.id">{{ p.title }}</option>
      </select>
      <p v-if="projectsFailed" class="t-text-muted" role="alert">The projects didn't load. <ActionButton link class="text-sm" @click="emit('reload')">Try Again</ActionButton></p>
      <p v-else-if="projects && !choices.length" class="t-text-muted" data-testid="paper-no-projects">There is no project to add it to yet. Make a new one.</p>
    </div>

    <div v-if="wizard.mode === 'paper'" class="grid gap-3">
      <p class="t-text-muted">The project keeps its name and who can see it.</p>
      <label v-if="price !== null" class="flex min-h-[44px] cursor-pointer items-center gap-3">
        <Checkbox :model-value="wizard.updateBudget" data-testid="paper-update-budget" @update:model-value="(v: boolean | 'indeterminate') => wizard.setUpdateBudget(v === true)" />
        <span>Change the project's budget to {{ dollars(price) }}</span>
      </label>
    </div>

    <div v-else class="grid gap-4">
      <ProjectsPaperLine :label="wizard.mode === 'phase' ? 'What to call the phase' : 'What to call it'" input-id="pw-name">
        <AppInput id="pw-name" :model-value="wizard.project.title" maxlength="160" class="min-h-[44px] sm:min-h-0" data-testid="paper-name" @update:model-value="(v: string | number) => wizard.editProject({ title: String(v) })" />
      </ProjectsPaperLine>
      <div class="grid gap-4 sm:grid-cols-2">
        <ProjectsPaperLine label="Budget" input-id="pw-budget" :note="budgetNote">
          <ProjectsPaperMoney input-id="pw-budget" :model-value="wizard.project.budget" placeholder="No budget" data-testid="paper-budget" @update:model-value="(v: number | null) => wizard.editProject({ budget: v })" />
        </ProjectsPaperLine>
        <ProjectsPaperLine label="Who is in charge" input-id="pw-lead">
          <select id="pw-lead" :value="wizard.project.assignedTo" :class="selectClass" data-testid="paper-in-charge" @change="wizard.editProject({ assignedTo: ($event.target as HTMLSelectElement).value })">
            <option value="">Decide later</option>
            <option v-for="p in people" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </ProjectsPaperLine>
        <ProjectsPaperLine v-if="wizard.mode === 'new' && teams.length > 1" label="Which of your teams it is for" input-id="pw-team">
          <select id="pw-team" :value="wizard.project.team" :class="selectClass" data-testid="paper-team" @change="wizard.editProject({ team: ($event.target as HTMLSelectElement).value })">
            <option v-for="t in teams" :key="t.id" :value="t.id">{{ t.name }}</option>
          </select>
        </ProjectsPaperLine>
      </div>
      <div class="flex min-h-[44px] items-center justify-between gap-4">
        <label for="pw-visible"><span class="block">Residents can see it</span><span class="type-meta block">The price and the paper stay with the board and whoever works on projects.</span></label>
        <AppSwitch id="pw-visible" :model-value="wizard.project.memberVisible" data-testid="paper-visible" @update:model-value="(v: boolean) => wizard.editProject({ memberVisible: v })" />
      </div>
      <p class="t-text-muted" data-testid="paper-status">{{ contract ? "It starts as Active, because the contract is signed." : "It starts in Planning, because a proposal is not agreed yet." }}</p>
    </div>
  </div>
</template>
