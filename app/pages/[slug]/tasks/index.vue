<script setup lang="ts">
/**
 * Tasks — every task assigned to me (registry entry `tasks`): Overdue, Open
 * (due soonest first) and the latest Done, from the same read as Home.
 *
 * Phone-first (docs/plan-ux-rollout.md W3.2): each section is a grouped list
 * of swipe rows (TasksTaskRow): swipe right, the check or the row's ⋯ marks a
 * task done (or not done again). `Review one by one` in the header stacks the
 * open tasks with the home's cards: Mark done flies the card out, Later sends
 * it to the bottom. Every done is instant with a 6 s Undo and written late
 * (useTaskQuickDone), so Undo makes no write.
 */
import { myTaskGroups, type HomeTask } from "#core/shared/home/board-team-home";
import { fromTasks } from "#core/shared/home/need-sources";
import type { NeedItem } from "#core/shared/home/needs";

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

const quick = useTaskQuickDone({ orgId: selectedOrgId, onCommitted: () => refresh() });
const tasks = computed(() => quick.view(data.value ?? []));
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

/* ---- Review one by one: the open tasks, overdue first ---------------------- */
const reviewing = ref(false);
const openTasks = computed(() => [...groups.value.overdue, ...groups.value.open]);
const cards = computed<NeedItem[]>(() => fromTasks(openTasks.value, "team", new Date()));
/** This pass's order: Later sends a card to the bottom. */
const order = ref<string[]>([]);
const reviewItems = computed(() => {
  const rank = new Map(order.value.map((k, i) => [k, i]));
  return [...cards.value].sort((a, b) => (rank.get(a.key) ?? -1) - (rank.get(b.key) ?? -1));
});
watch(reviewing, (v) => v && (order.value = []));
const live = ref("");
const taskOf = (key: string) => openTasks.value.find((t) => `task:${t.id}` === key) ?? null;
const said = (t: string) => (/[.?!]$/.test(t) ? t : `${t}.`);

/** What ⌘Z in the stack undoes: the last done, or the last Later. */
const lastStep = shallowRef<"done" | { order: string[] } | null>(null);
function onDo(key: string) {
  const t = taskOf(key);
  if (!t) return;
  quick.setDone(t, true);
  lastStep.value = "done";
  live.value = `${said(`Done: ${t.title || "Task"}`)} Undo is available.`;
}
function onLater(key: string) {
  const t = taskOf(key);
  const was = reviewItems.value.map((i) => i.key);
  lastStep.value = { order: was };
  order.value = [...was.filter((k) => k !== key), key];
  live.value = t ? `${t.title || "Task"}: moved to the bottom.` : "";
}
function onUndo() {
  const step = lastStep.value;
  lastStep.value = null;
  if (step === "done" && quick.undoLast()) live.value = "Back.";
  else if (step && step !== "done") {
    order.value = step.order;
    live.value = "Back.";
  } else live.value = "Nothing to undo.";
}
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Tasks">
        <!-- Always given (AppPageHeader reads its slots once); the button shows itself from two open tasks. -->
        <template #actions>
          <ClientOnly>
            <AppReviewMode
              v-model:open="reviewing"
              :items="reviewItems"
              label="Tasks"
              :leaves="() => true"
              :live="live"
              @do="onDo"
              @later="onLater"
              @undo="onUndo"
            >
              <template #card="{ item, doIt, later }">
                <HomeNeedCard :item="item" @do="doIt" @later="later" />
              </template>
              <template #peek="{ item }">
                <HomeNeedCard :item="item" aria-hidden="true" />
              </template>
              <template #row="{ item, doIt, later }">
                <HomeNeedCard :item="item" row @do="doIt" @later="later" />
              </template>
              <template #empty="{ close }">
                <AppEmptyState icon="lucide:circle-check-big" title="No tasks are waiting on you" data-testid="tasks-review-done">
                  <template #actions>
                    <AppButton v-if="lastStep" variant="ghost" class="min-h-11" data-testid="tasks-review-undo" @click="onUndo">
                      <Icon name="lucide:undo-2" class="size-4" />
                      Undo
                    </AppButton>
                    <AppButton class="min-h-11" @click="close">Done</AppButton>
                  </template>
                </AppEmptyState>
              </template>
            </AppReviewMode>
          </ClientOnly>
        </template>
      </AppPageHeader>

      <div v-if="loading && !tasks.length" class="ios-card p-6 t-text-muted text-sm">Loading…</div>

      <AppEmptyState
        v-else-if="!tasks.length"
        icon="lucide:circle-check-big"
        title="No tasks are assigned to you"
        description="When someone gives you a task on a project or request, it appears here."
      />

      <template v-else>
        <p v-if="nothingOpen" class="text-sm t-text-muted" data-testid="tasks-all-done">No tasks are waiting on you.</p>
        <section v-for="s in sections" :key="s.key" class="space-y-2" :data-testid="`tasks-${s.key}`">
          <h2 class="type-meta px-4">{{ s.title }} · {{ s.rows.length }}</h2>
          <AppSwipeList class="ios-card overflow-hidden divide-y">
            <TasksTaskRow v-for="t in s.rows" :key="t.id" :task="t" :done="quick.isDone(t)" @toggle="quick.toggle(t)" />
          </AppSwipeList>
        </section>
      </template>
    </PageContainer>
  </div>
</template>
