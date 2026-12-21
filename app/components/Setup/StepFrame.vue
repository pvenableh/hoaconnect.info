<!--
  SetupStepFrame — a setup step's own page (Building, Members, Board).

  Setup and management used to share pages: Setup's Building link opened the
  everyday Units page, with its Owing figures, voting weights and card grid, so
  an admin setting up could not tell which of the two they were in. A step page
  holds only what the step asks for, says where it sits in the checklist, and
  ends with the way on: back to the checklist, or the next step.

  The steps, their order and what is done come from /api/org/setup-progress, the
  same answer the checklist reads (core/shared/home/setup-progress.ts). A page
  calls `refresh()` (exposed) after it adds something, so "done" follows.
-->
<script setup lang="ts">
import type { GuideScreen } from "#core/shared/guides/types";
import type { SetupProgress, SetupStepKey } from "#core/shared/home/setup-progress";

const props = defineProps<{
  step: SetupStepKey;
  title: string;
  description: string;
  /** Which guides How This Works offers here. */
  guide?: GuideScreen;
}>();

const { buildOrgPath } = useOrgNavigation();

// Exposed before the first await (Vue drops a defineExpose that comes after one);
// the functions reach the data read below.
let reread: () => Promise<void> = async () => {};
defineExpose({ refresh: () => reread() });

const { selectedOrgId } = await useSelectedOrg();

const { data: progress, refresh } = await useAsyncData(
  () => `setup-step-progress-${selectedOrgId.value}`,
  async () =>
    selectedOrgId.value
      ? await $fetch<SetupProgress>("/api/org/setup-progress", { query: { orgId: selectedOrgId.value } }).catch(() => null)
      : null,
  { watch: [selectedOrgId], server: false },
);

// Once the community runs there is no checklist: the page is a plain settings
// page, with Settings to go back to and no step line or footer.
const settingUp = computed(() => !!progress.value && !progress.value.launched);
// In the checklist's order: the required steps, then the optional ones (SetupChecklist),
// so "Step 3 of 7" and Next follow the list the admin just left.
const steps = computed(() => {
  const all = progress.value?.steps ?? [];
  return [...all.filter((s) => s.required), ...all.filter((s) => !s.required)];
});
const index = computed(() => steps.value.findIndex((s) => s.key === props.step));
const current = computed(() => steps.value[index.value] ?? null);
const next = computed(() => (index.value >= 0 ? steps.value[index.value + 1] ?? null : null));
// The checklist's labels say what done looks like ("Members added"); a button
// names the place it goes.
const STEP_NAME: Record<SetupStepKey, string> = {
  units: "Building",
  members: "Members",
  board: "Board",
  features: "Features",
  payouts: "Payment setup",
  dues: "Dues",
  site: "Public site",
};

/** "Step 1 of 7 · Required · 2 of 40 entered" */
const meta = computed(() => {
  if (!current.value) return null;
  return [
    `Step ${index.value + 1} of ${steps.value.length}`,
    current.value.required ? "Required" : "Optional",
  ];
});

reread = async () => {
  await refresh();
};
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6" data-testid="setup-step" :data-step="step">
      <AppPageHeader
        :title="title"
        :description="description"
        :back-to="buildOrgPath(settingUp ? '/' : '/admin/settings')"
        :back-label="settingUp ? 'Checklist' : 'Settings'"
      >
        <template #actions><GuidePanel v-if="guide" :screen="guide" /></template>
      </AppPageHeader>

      <div v-if="settingUp && current" class="setup-step__status" data-testid="setup-step-status">
        <span class="setup-step__dot" :class="current.done ? 'bg-success' : 't-bg-subtle'" aria-hidden="true">
          <Icon v-if="current.done" name="lucide:check" class="size-3.5 text-white" />
        </span>
        <span class="type-card">{{ current.done ? "Done" : "Not done yet" }}</span>
        <span class="type-meta">{{ current.detail }}</span>
        <span class="type-meta ml-auto">{{ meta?.join(" · ") }}</span>
      </div>

      <slot :progress="progress" :refresh="refresh" />

      <footer v-if="settingUp" class="setup-step__foot">
        <AppButton as-child variant="outline">
          <NuxtLink :to="buildOrgPath('/')"><Icon name="lucide:list-todo" /> Back to the checklist</NuxtLink>
        </AppButton>
        <AppButton v-if="next" as-child>
          <NuxtLink :to="buildOrgPath(next.path)" data-testid="setup-step-next">Next: {{ STEP_NAME[next.key] }} <Icon name="lucide:arrow-right" /></NuxtLink>
        </AppButton>
      </footer>
    </PageContainer>
  </div>
</template>

<style scoped>
.setup-step__status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
  padding: 0.75rem 1rem;
  border-radius: 1rem;
  background: var(--theme-bg-secondary);
}
.setup-step__dot {
  display: grid;
  place-items: center;
  width: 1.25rem;
  height: 1.25rem;
  border-radius: 999px;
}
.setup-step__foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
  padding-top: 0.5rem;
}
</style>
