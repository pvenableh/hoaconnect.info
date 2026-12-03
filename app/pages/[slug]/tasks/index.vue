<script setup lang="ts">
/**
 * Tasks — every task assigned to me (registry entry `tasks`): Overdue, Open
 * (due soonest first) and the latest Done. The same rows and wording as Home's
 * "Needs you" (HomeTaskRow, taskDueLabel), from the same read.
 */
import { myTaskGroups, type HomeTask } from "#core/shared/home/board-team-home";

definePageMeta({
  middleware: ["nav-gate"],
  layout: "auth",
});

const { selectedOrgId } = await useSelectedOrg();
const { list } = useTasks();
const { data, status, refresh } = useAsyncData(
  () => `my-tasks-${selectedOrgId.value}`,
  async () => (selectedOrgId.value ? ((await list({ assignee: "me", parent: "none" }).catch(() => [])) as HomeTask[]) : []),
  { watch: [selectedOrgId], server: false, default: () => [] as HomeTask[] }
);
// server: false renders "idle" on the server: count it as loading, not as "no tasks".
const loading = computed(() => status.value === "idle" || status.value === "pending");
const tasks = computed(() => data.value ?? []);
const today = new Date().toISOString().slice(0, 10);
const groups = computed(() => myTaskGroups(tasks.value, today));
const sections = computed(() =>
  [
    { key: "overdue", title: "Overdue", rows: groups.value.overdue },
    { key: "open", title: "Open", rows: groups.value.open },
    { key: "done", title: "Done recently", rows: groups.value.done },
  ].filter((s) => s.rows.length)
);
const nothingOpen = computed(() => !groups.value.overdue.length && !groups.value.open.length);
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Tasks" />

      <div v-if="loading && !tasks.length" class="ios-card p-6 t-text-muted text-sm">Loading…</div>

      <AppEmptyState
        v-else-if="!tasks.length"
        icon="lucide:circle-check-big"
        title="No tasks are assigned to you"
        description="When someone gives you a task on a project or request, it appears here."
      />

      <template v-else>
        <p v-if="nothingOpen" class="text-sm t-text-muted" data-testid="tasks-all-done">No tasks are waiting on you.</p>
        <section v-for="s in sections" :key="s.key" class="space-y-3" :data-testid="`tasks-${s.key}`">
          <h2 class="t-eyebrow">{{ s.title }} <span class="t-text-muted">· {{ s.rows.length }}</span></h2>
          <AppCard class="overflow-hidden py-0">
            <ul class="divide-y">
              <HomeTaskRow v-for="t in s.rows" :key="t.id" :task="t" @changed="() => refresh()" />
            </ul>
          </AppCard>
        </section>
      </template>
    </PageContainer>
  </div>
</template>
