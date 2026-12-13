<!--
  AgingTab — the Aging tab (docs/spec-receivables.md §6): what is owed, aged
  by days past due, one table per fund, by household or by unit, with a fund
  filter and a CSV of the same rows. GET receivables/aging (agingByFund; a
  charge with no fund is Operating).
-->
<script setup lang="ts">
import { money, errorOf, fdate } from "./receivables";

const props = defineProps<{ orgId: string; version: number }>();

interface AgingRow {
  memberId: string;
  memberName: string;
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
  outstanding: number;
  oldestDueDate: string | null;
}
interface AgingTable {
  fundId: string;
  fundName: string;
  report: { rows: AgingRow[]; totals: Omit<AgingRow, "memberId" | "memberName" | "oldestDueDate"> };
}

const by = ref<"member" | "unit">("member");
const fundId = ref("");

const { data, status, error, refresh } = useAsyncData(
  () => `receivables-aging-${props.orgId}-${by.value}`,
  () => $fetch<{ funds: AgingTable[] }>("/api/org/receivables/aging", { query: { orgId: props.orgId, by: by.value } }),
  { server: false, watch: [() => props.orgId, () => props.version, by], default: () => ({ funds: [] as AgingTable[] }) },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const allTables = computed(() => data.value?.funds ?? []);
const tables = computed(() => allTables.value.filter((t) => !fundId.value || t.fundId === fundId.value));
const fundOptions = computed(() => allTables.value.map((t) => ({ value: t.fundId, label: t.fundName })));
watch(fundOptions, (o) => {
  if (fundId.value && !o.some((x) => x.value === fundId.value)) fundId.value = "";
});

const csvHref = computed(() => {
  const q = new URLSearchParams({ orgId: props.orgId, by: by.value, format: "csv", ...(fundId.value ? { fundId: fundId.value } : {}) });
  return `/api/org/receivables/aging?${q.toString()}`;
});
const BUCKETS = [
  { key: "current", label: "Current" },
  { key: "d1_30", label: "1-30" },
  { key: "d31_60", label: "31-60" },
  { key: "d61_90", label: "61-90" },
  { key: "d90_plus", label: "90+" },
] as const;

/** The oldest bucket holding money: "31-60 days: $120.00 · oldest due Oct 1". */
const lateOf = (r: AgingRow) => r.d1_30 + r.d31_60 + r.d61_90 + r.d90_plus > 0;
function agingMeta(r: AgingRow): string {
  const oldest = [...BUCKETS].reverse().find((b) => b.key !== "current" && r[b.key] > 0);
  const bucket = oldest ? `${oldest.label} days: ${money(r[oldest.key])}` : "Not yet due";
  return [bucket, r.oldestDueDate ? `oldest due ${fdate(r.oldestDueDate)}` : ""].filter(Boolean).join(" · ");
}
</script>

<template>
  <div class="space-y-4" data-testid="aging-panel">
    <section class="ios-card p-4 sm:p-6 space-y-3" aria-labelledby="ag-title">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 id="ag-title" class="type-card t-text">Who owes what</h2>
        <div class="flex flex-wrap items-center gap-2">
          <AppSegmentedControl
            v-model="by"
            size="sm"
            label="Group by"
            :items="[{ value: 'unit', label: 'By Home' }, { value: 'member', label: 'By Household' }]"
          />
          <select v-if="fundOptions.length > 1" v-model="fundId" aria-label="Fund" class="px-3 py-1.5 border rounded-md bg-background text-sm" data-testid="aging-fund">
            <option value="">All funds</option>
            <option v-for="f in fundOptions" :key="f.value" :value="f.value">{{ f.label }}</option>
          </select>
          <AppButton as="a" :href="csvHref" variant="outline" size="sm" class="rounded-md" data-testid="aging-csv">
            <Icon name="lucide:download" class="w-4 h-4 mr-1.5" /> CSV
          </AppButton>
        </div>
      </div>
      <p class="text-xs t-text-muted">Aged by days past each charge's due date, as of today. A charge with no fund counts as Operating.</p>
    </section>

    <div v-if="pending" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading aging" /></div>
    <div v-else-if="error" class="ios-card">
      <AppEmptyState icon="lucide:hourglass" title="Aging isn't available" :description="errorOf(error)" size="sm">
        <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
      </AppEmptyState>
    </div>
    <div v-else-if="!tables.length || tables.every((t) => !t.report.rows.length)" class="ios-card">
      <AppEmptyState icon="lucide:circle-check" title="Nothing is past due" description="Every charge is paid or not yet due." size="sm" />
    </div>

    <template v-else>
      <section v-for="t in tables" :key="t.fundId" class="ios-card p-4 sm:p-6 space-y-3" :aria-labelledby="`ag-${t.fundId}`" :data-fund="t.fundId">
        <div class="flex items-baseline justify-between gap-2">
          <h3 :id="`ag-${t.fundId}`" class="type-card t-text">{{ t.fundName }}</h3>
          <p class="text-sm tabular-nums t-text">{{ money(t.report.totals.outstanding) }} owed</p>
        </div>
        <!-- Phone (W10.3): one row a household, what it owes on the right and its oldest late bucket under it. The desk: every bucket. -->
        <ul class="md:hidden -mx-4 divide-y" :aria-label="`${t.fundName}: who owes what`" data-testid="aging-phone-list">
          <li v-for="r in t.report.rows" :key="r.memberId">
            <AppGroupedRow :title="r.memberName" :meta="agingMeta(r)" :trailing="money(r.outstanding)" :status="lateOf(r) ? 'bad' : 'warn'" :status-label="lateOf(r) ? 'Past due' : 'Not yet due'" />
          </li>
        </ul>
        <div class="hidden md:block overflow-x-auto">
          <table class="w-full min-w-[34rem] text-sm tabular-nums">
            <thead>
              <tr class="text-left t-text-muted text-xs">
                <th scope="col" class="py-1.5 pr-3 font-medium">{{ by === "unit" ? "Home" : "Household" }}</th>
                <th v-for="b in BUCKETS" :key="b.key" scope="col" class="py-1.5 px-2 text-right font-medium">{{ b.label }}</th>
                <th scope="col" class="py-1.5 pl-2 text-right font-medium">Owed</th>
              </tr>
            </thead>
            <tbody class="divide-y">
              <tr v-for="r in t.report.rows" :key="r.memberId">
                <th scope="row" class="py-2 pr-3 text-left font-medium t-text">
                  {{ r.memberName }}
                  <span v-if="r.oldestDueDate" class="block text-xs font-normal t-text-muted">oldest due {{ fdate(r.oldestDueDate) }}</span>
                </th>
                <td v-for="b in BUCKETS" :key="b.key" class="py-2 px-2 text-right" :class="r[b.key] ? 't-text' : 't-text-muted'">{{ r[b.key] ? money(r[b.key]) : "—" }}</td>
                <td class="py-2 pl-2 text-right font-medium t-text">{{ money(r.outstanding) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>
