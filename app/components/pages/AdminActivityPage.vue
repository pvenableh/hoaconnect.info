<script setup lang="ts">
/**
 * Community activity (admin). Plan W11.3, 2.9 "Tables": the recent activity is
 * a table at the desk (who, what, which page or file, when; sortable) and, on
 * a phone, the table's phone row: who and when, then the event and what it
 * touched, with "Show more". On a phone the window and the type fold into one
 * Filter sheet with chips, and the four figures fold behind a row; the chart
 * and the top lists stay as they are. No new reads: the same one request.
 */
import { VisXYContainer, VisLine, VisAxis, VisArea } from "@unovis/vue";
import { ChartContainer, type ChartConfig } from "~/components/ui/chart";
import {
  summarizeActivity,
  dailySeries,
  memberLabel,
  type ActivityRow,
} from "#core/shared/activity/summary";
import type { DataTableColumn } from "~/components/App/DataTable.vue";
import type { FilterChip } from "~/components/App/FilterSheet.vue";

const { selectedOrgId } = await useSelectedOrg();
const orgId = computed(() => selectedOrgId.value);

// Both filters are segmented controls now, so both carry string values (and no
// `as const` — the control's items prop is mutable). The window converts to a
// number at the two places that do date maths.
const RANGES = [
  { value: "7", label: "7d" },
  { value: "30", label: "30d" },
  { value: "90", label: "90d" },
];

const TYPE_FILTERS = [
  { value: "", label: "All" },
  { value: "page_view", label: "Page views" },
  { value: "download", label: "Downloads" },
  { value: "session_start", label: "Logins" },
];

const range = ref("30");
const rangeDays = computed(() => Number(range.value));
const eventType = ref<string>("");
const loading = ref(true);
const accessDenied = ref(false);
const rows = ref<ActivityRow[]>([]);

const EVENT_LABELS: Record<string, string> = {
  page_view: "Page view",
  download: "Download",
  doc_view: "Doc view",
  session_start: "Login",
  login: "Login",
  logout: "Logout",
  payment: "Payment",
  request: "Request",
  profile_update: "Profile",
  upload: "Upload",
  search: "Search",
};

// The figures count the rows read. At the cap there are more, so a figure reads "500+", never a false total.
const ACTIVITY_LIMIT = 500;
const capped = computed(() => rows.value.length >= ACTIVITY_LIMIT);
const atLeast = (n: number) => `${n.toLocaleString()}${capped.value && n > 0 ? "+" : ""}`;

const load = async () => {
  if (!orgId.value) return;
  loading.value = true;
  accessDenied.value = false;
  try {
    const from = new Date(Date.now() - rangeDays.value * 86400000).toISOString();
    const res = await $fetch<{ activity: ActivityRow[]; scope: "all" | "own" }>(
      "/api/org/activity",
      { query: { orgId: orgId.value, from, limit: ACTIVITY_LIMIT, ...(eventType.value ? { eventType: eventType.value } : {}) } }
    );
    // This is the admin overview — members (scope "own") don't belong here.
    if (res.scope !== "all") {
      accessDenied.value = true;
      rows.value = [];
    } else {
      rows.value = res.activity || [];
    }
  } catch (err: any) {
    if (err?.statusCode === 403 || err?.response?.status === 403) accessDenied.value = true;
    rows.value = [];
  } finally {
    loading.value = false;
  }
};

onMounted(load);
watch([range, eventType], load);

const summary = computed(() => summarizeActivity(rows.value));
const series = computed(() =>
  dailySeries(summary.value.byDay, new Date().toISOString().slice(0, 10), rangeDays.value)
);

const stats = computed(() => [
  { label: "Total events", value: atLeast(summary.value.total), icon: "lucide:activity" },
  { label: "Page views", value: atLeast(summary.value.pageViews), icon: "lucide:eye" },
  { label: "Downloads", value: atLeast(summary.value.downloads), icon: "lucide:download" },
  { label: "Active residents", value: atLeast(summary.value.activeMembers), icon: "lucide:users-round" },
]);

const chartConfig: ChartConfig = { count: { label: "Events", color: "var(--chart-1)" } };
const x = (_: { date: string; count: number }, i: number) => i;
const y = (d: { date: string; count: number }) => d.count;
const tickFormat = (i: number) => {
  const item = series.value[i];
  if (!item) return "";
  return new Date(item.date + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

const fmtTime = (d?: string | null) =>
  d ? new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

// ── Recent activity: a table at the desk, its phone row below 640 px ─────────
const RECENT_MAX = 100;
const recent = computed(() => rows.value.slice(0, RECENT_MAX));
const eventLabel = (r: ActivityRow) => EVENT_LABELS[r.event_type || ""] || r.event_type || "";
const columns: DataTableColumn<ActivityRow>[] = [
  { key: "who", label: "Who", sortable: true, value: (r) => memberLabel(r.member) },
  { key: "event", label: "Event", sortable: true, value: eventLabel },
  { key: "what", label: "Page or file", value: (r) => r.label || r.path || "" },
  { key: "when", label: "When", align: "right", sortable: true, class: "tabular-nums", value: (r) => r.date_created || "" },
];
const phoneRow = { primary: "who", trailing: "when", meta: ["event", "what"] };

// ── Filters: segmented controls at the desk, one sheet on a phone ───────────
const phoneLayout = usePhoneLayout();
const filtersOpen = ref(false);
const DEFAULT_RANGE = "30";
const filterChips = computed<FilterChip[]>(() => [
  ...(range.value !== DEFAULT_RANGE ? [{ key: "range", label: `Last ${range.value} days` }] : []),
  ...(eventType.value ? [{ key: "type", label: TYPE_FILTERS.find((t) => t.value === eventType.value)?.label ?? eventType.value }] : []),
]);
function removeChip(key: string) {
  if (key === "range") range.value = DEFAULT_RANGE;
  if (key === "type") eventType.value = "";
}
function clearFilters() {
  range.value = DEFAULT_RANGE;
  eventType.value = "";
}
</script>

<template>
  <div class="space-y-6 p-4 sm:p-6 max-w-6xl mx-auto">
    <AppPageHeader
      title="Activity"
      description="Resident page views, downloads, and logins across the community."
    >
      <template v-if="!phoneLayout" #actions>
        <AppSegmentedControl v-model="range" :items="RANGES" size="sm" label="Time range" />
      </template>
    </AppPageHeader>

    <div v-if="accessDenied" class="rounded-xl border t-border">
      <AppEmptyState
        icon="lucide:lock"
        title="You don't have access to community activity"
        description="Activity covers every resident, so it sits behind the “View activity” permission. Ask an org admin to grant it."
      />
    </div>

    <template v-else>
      <!-- On a phone: the window and the type in one Filter sheet, chips beneath. -->
      <div v-if="phoneLayout" class="flex flex-wrap items-center gap-2" data-testid="activity-phone-filters">
        <AppFilterSheet
          v-model:open="filtersOpen"
          title="Filter activity"
          :chips="filterChips"
          @remove="removeChip"
          @clear="clearFilters"
        >
          <div class="flex flex-col gap-1.5">
            <span class="type-label t-text-muted">Time range</span>
            <AppSegmentedControl v-model="range" :items="RANGES" size="sm" label="Time range" />
          </div>
          <div class="flex flex-col gap-1.5">
            <span class="type-label t-text-muted">Event type</span>
            <AppSegmentedControl v-model="eventType" :items="TYPE_FILTERS" size="sm" label="Event type" />
          </div>
        </AppFilterSheet>
      </div>

      <!-- Figures: behind a row on a phone, where who did what comes first -->
      <AppPhoneFold label="Figures">
        <AppStatBand class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <AppStatCard
            v-for="s in stats"
            :key="s.label"
            :label="s.label"
            :value="s.value"
            :icon="s.icon"
            :loading="loading"
          />
        </AppStatBand>
      </AppPhoneFold>

      <!-- Type filter -->
      <AppSegmentedControl v-if="!phoneLayout" v-model="eventType" :items="TYPE_FILTERS" size="sm" label="Event type" />

      <!-- Recent activity: the table at the desk; who, what and when on a phone -->
      <section class="space-y-2" data-testid="activity-recent">
        <h2 class="type-section">Recent activity</h2>
        <div class="ios-card overflow-hidden px-2 pb-2">
          <AppDataTable
            :columns="columns"
            :rows="recent"
            :phone="phoneRow"
            :phone-page-size="25"
            :loading="loading"
            :loading-rows="8"
            :filtered="!!eventType"
            empty-icon="lucide:activity"
            empty-title="No activity in this period"
            :empty-description="eventType ? 'Nothing of this type was recorded — try All, or a longer window.' : 'Try a longer window.'"
          >
            <template #cell-who="{ value }">
              <span class="t-text">{{ value }}</span>
            </template>
            <template #cell-event="{ value }">
              <span class="t-text-muted">{{ value }}</span>
            </template>
            <template #cell-what="{ value }">
              <span class="t-text-muted break-all">{{ value || "—" }}</span>
            </template>
            <template #cell-when="{ row }">
              <span class="t-text-muted tabular-nums">{{ fmtTime(row.date_created) }}</span>
            </template>
          </AppDataTable>
        </div>
      </section>

      <!-- Trend chart: behind a Summary row on a phone -->
      <AppPhoneFold>
        <AppCard>
          <div class="p-6 pb-2">
            <CardTitle class="text-base">Activity over time</CardTitle>
            <CardDescription>Events per day, last {{ rangeDays }} days</CardDescription>
          </div>
          <CardContent>
            <ClientOnly>
              <!-- Small axis labels: set here, not in ui/chart (kept stock). -->
              <ChartContainer
                :config="chartConfig"
                class="h-[200px] w-full"
                style="--vis-axis-tick-label-font-size: 10px; --vis-axis-label-font-size: 10px"
              >
                <VisXYContainer :data="series" :margin="{ top: 8, right: 12, bottom: 24, left: 32 }">
                  <VisArea :x="x" :y="y" color="var(--chart-1)" :opacity="0.1" />
                  <VisLine :x="x" :y="y" color="var(--chart-1)" :lineWidth="2" />
                  <VisAxis type="x" :tickFormat="tickFormat" :numTicks="6" :gridLine="false" />
                  <VisAxis type="y" :gridLine="true" />
                </VisXYContainer>
              </ChartContainer>
              <template #fallback><div class="h-[200px] w-full" /></template>
            </ClientOnly>
          </CardContent>
        </AppCard>
      </AppPhoneFold>

      <!-- Top lists: grouped lists, counts trailing -->
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <section class="space-y-2">
          <h2 class="type-section">Top documents</h2>
          <AppGroupedList
            :empty="!summary.topTargets.length"
            empty-icon="lucide:download"
            empty-title="No downloads yet"
            empty-description="Documents residents open get counted here."
          >
            <AppGroupedRow v-for="t in summary.topTargets" :key="t.key" :title="t.label" :trailing="String(t.count)" />
          </AppGroupedList>
        </section>
        <section class="space-y-2">
          <h2 class="type-section">Top pages</h2>
          <AppGroupedList
            :empty="!summary.topPaths.length"
            empty-icon="lucide:eye"
            empty-title="No page views yet"
            empty-description="The pages residents visit get counted here."
          >
            <AppGroupedRow v-for="p in summary.topPaths" :key="p.key" :title="p.label" :trailing="String(p.count)" />
          </AppGroupedList>
        </section>
        <section class="space-y-2">
          <h2 class="type-section">Most active residents</h2>
          <AppGroupedList
            :empty="!summary.topMembers.length"
            empty-icon="lucide:users-round"
            empty-title="Nobody active yet"
            empty-description="Residents appear here once they use the portal."
          >
            <AppGroupedRow v-for="m in summary.topMembers" :key="m.key" :title="m.label" :trailing="String(m.count)" />
          </AppGroupedList>
        </section>
      </div>
    </template>
  </div>
</template>
