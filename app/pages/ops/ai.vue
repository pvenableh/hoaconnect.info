<script setup lang="ts">
// Operator console: assistant history (docs/plan-ai-access.md §4 P8). App Admin
// only. Lists carry no question or answer text; opening a turn, showing the
// unanswered questions or exporting reads it, and each is recorded.
import { failureReason } from "#core/shared/failure-reason";
import {
  AI_ACTIVITY_ROUTE_LABELS,
  AI_ACTIVITY_SURFACES,
  AI_ACTIVITY_SURFACE_LABELS,
  groupByConversation,
  subjectLabel,
  type ActivityRow,
  type ActivitySummary,
} from "#core/shared/ai/activity";

definePageMeta({ middleware: ["auth"], layout: "auth" });
useHead({ title: "Assistant · Operations" });

const route = useRoute();
const router = useRouter();

const FILTERS = ["org", "user", "subject", "surface", "route", "days"] as const;
const query = computed(() =>
  Object.fromEntries(FILTERS.filter((k) => route.query[k]).map((k) => [k, String(route.query[k])])),
);
const page = computed(() => Math.max(1, Number(route.query.page) || 1));

const { data, pending, error } = await useFetch<
  ActivitySummary & { rows: ActivityRow[]; page: number; limit: number; total: number; truncated: boolean }
>("/api/ops/ai-activity", { query: computed(() => ({ ...query.value, page: page.value })) });

function set(next: Record<string, string | undefined>) {
  const merged: Record<string, any> = { ...route.query, page: undefined, ...next };
  void router.replace({ query: Object.fromEntries(Object.entries(merged).filter(([, v]) => v && v !== "all")) });
}

const windows = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
];
const surfaces = [{ value: "all", label: "All" }, ...AI_ACTIVITY_SURFACES.map((s) => ({ value: s, label: AI_ACTIVITY_SURFACE_LABELS[s] }))];
const routes = [{ value: "all", label: "All routes" }, ...Object.entries(AI_ACTIVITY_ROUTE_LABELS).map(([value, label]) => ({ value, label }))];

/** A community, person or subject filter in force, named from the rows it left. */
const chips = computed(() => {
  const d = data.value;
  return [
    query.value.org && { key: "org", label: d?.byCommunity[0]?.label ?? "One community" },
    query.value.user && { key: "user", label: d?.byPerson[0]?.label ?? "One person" },
    query.value.subject && { key: "subject", label: subjectLabel(query.value.subject) },
  ].filter(Boolean) as { key: string; label: string }[];
});

const breakdowns = computed(() => [
  { title: "By subject", param: "subject", rows: data.value?.bySubject ?? [] },
  { title: "By community", param: "org", rows: data.value?.byCommunity ?? [] },
  { title: "By person", param: "user", rows: data.value?.byPerson ?? [] },
]);

const percent = computed(() => {
  const t = data.value?.totals;
  return t?.routed ? `${Math.round((t.records / t.routed) * 100)}%` : "—";
});

const threads = computed(() => groupByConversation(data.value?.rows ?? []));
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total ?? 0) / (data.value?.limit ?? 50))));

const exportUrl = computed(() => `/api/ops/ai-activity/export?${new URLSearchParams(query.value)}`);

// The unanswered questions are text: read only when asked for, and recorded.
const unanswered = ref<any[] | null>(null);
const unansweredLoading = ref(false);
async function showUnanswered() {
  unansweredLoading.value = true;
  try {
    unanswered.value = (await $fetch<{ turns: any[] }>("/api/ops/ai-activity/unanswered", { query: query.value })).turns;
  } catch {
    unanswered.value = null;
  } finally {
    unansweredLoading.value = false;
  }
}
watch(query, () => (unanswered.value = null));
</script>

<template>
  <OpsShell title="Assistant" description="What people ask, what the records answer, and who changed the settings. Opening any text is recorded.">
    <div class="flex flex-wrap items-center gap-2">
      <AppSegmentedControl :items="windows" :model-value="query.days ?? '30'" size="sm" label="Window" @update:model-value="(v: string) => set({ days: v })" />
      <div class="-mx-4 max-w-full overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <AppSegmentedControl :items="surfaces" :model-value="query.surface ?? 'all'" size="sm" label="Surface" @update:model-value="(v: string) => set({ surface: v })" />
      </div>
      <div class="-mx-4 max-w-full overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <AppSegmentedControl :items="routes" :model-value="query.route ?? 'all'" size="sm" label="Route" @update:model-value="(v: string) => set({ route: v })" />
      </div>
      <ActionButton v-for="c in chips" :key="c.key" size="sm" icon="lucide:x" @click="set({ [c.key]: undefined })">{{ c.label }}</ActionButton>
    </div>

    <div v-if="error" class="py-10">
      <AppEmptyState title="Couldn't load the history" :description="failureReason(error, 'Reload the page to try again.')" icon="lucide:triangle-alert" />
    </div>
    <p v-else-if="pending && !data" class="type-meta py-10">Loading…</p>

    <template v-else-if="data">
      <div class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" data-ai-totals>
        <div class="ios-card p-3"><p class="type-section tabular-nums">{{ data.totals.turns }}</p><p class="type-micro t-text-muted">questions</p></div>
        <div class="ios-card p-3"><p class="type-section tabular-nums">{{ percent }}</p><p class="type-micro t-text-muted">answered from records</p></div>
        <div class="ios-card p-3"><p class="type-section tabular-nums">{{ data.totals.credits }}</p><p class="type-micro t-text-muted">credits</p></div>
        <div class="ios-card p-3"><p class="type-section tabular-nums">{{ data.totals.unanswered }}</p><p class="type-micro t-text-muted">records couldn't answer</p></div>
      </div>
      <p v-if="data.truncated" class="mt-2 type-micro text-warning">Counting the newest 5,000 turns only. Narrow the window or the filters.</p>

      <section class="ios-card mt-4 p-4" data-ai-unanswered>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="type-card t-text">Questions the records couldn't answer</h2>
          <AppButton v-if="!unanswered" variant="outline" size="sm" :disabled="unansweredLoading || !data.totals.unanswered" @click="showUnanswered">
            {{ unansweredLoading ? "Loading…" : "Show the questions" }}
          </AppButton>
        </div>
        <p v-if="unanswered && !unanswered.length" class="mt-2 type-meta">None with text kept.</p>
        <ul v-else-if="unanswered" class="mt-2 divide-y t-border">
          <li v-for="t in unanswered" :key="t.id" class="py-2">
            <p class="type-meta t-text break-words">{{ t.question }}</p>
            <p class="type-micro t-text-muted">{{ subjectLabel(t.subject) }} · {{ t.community }}</p>
          </li>
        </ul>
      </section>

      <div class="mt-4 grid gap-3 lg:grid-cols-3">
        <section v-for="b in breakdowns" :key="b.param" class="ios-card p-4" :data-ai-by="b.param">
          <h2 class="type-card t-text">{{ b.title }}</h2>
          <p v-if="!b.rows.length" class="mt-2 type-meta">Nothing in this window.</p>
          <ul v-else class="mt-2 space-y-1">
            <li v-for="g in b.rows.slice(0, 12)" :key="g.key">
              <button type="button" class="flex w-full items-baseline justify-between gap-3 text-left" :disabled="!g.key" @click="set({ [b.param]: g.key })">
                <span class="type-meta t-text min-w-0 truncate">{{ g.label }}</span>
                <span class="type-micro t-text-muted shrink-0 tabular-nums">{{ g.turns }} · {{ g.records }} from records · {{ g.credits }} cr</span>
              </button>
            </li>
          </ul>
        </section>
      </div>

      <section class="ios-card mt-4" data-ai-turns>
        <div class="flex items-center justify-between gap-2 px-4 pt-4">
          <h2 class="type-card t-text">Turns</h2>
          <AppButton v-if="data.total" variant="outline" size="sm" as="a" :href="exportUrl" download>Export CSV</AppButton>
        </div>
        <p v-if="!data.rows.length" class="type-meta px-4 py-3">No turns in this window.</p>
        <ul v-else class="divide-y t-border">
          <template v-for="t in threads" :key="t.key">
            <li v-if="t.chat && t.turns.length > 1" :data-conversation="t.key">
              <p class="type-micro t-text-muted px-4 pt-3">Conversation · {{ t.turns.length }} turns</p>
              <ul class="ml-4 border-l t-border">
                <OpsAiTurn v-for="turn in t.turns" :key="turn.id" :turn="turn" />
              </ul>
            </li>
            <OpsAiTurn v-else :turn="t.turns[0]!" />
          </template>
        </ul>
        <div v-if="pages > 1" class="flex items-center justify-between gap-2 px-4 pb-4 pt-2">
          <AppButton variant="ghost" size="sm" :disabled="page <= 1" @click="set({ page: String(page - 1) })">Newer</AppButton>
          <span class="type-micro t-text-muted">Page {{ page }} of {{ pages }}</span>
          <AppButton variant="ghost" size="sm" :disabled="page >= pages" @click="set({ page: String(page + 1) })">Older</AppButton>
        </div>
      </section>

      <OpsAiSettingsChanges class="mt-4" :org-id="query.org" />
    </template>
  </OpsShell>
</template>
