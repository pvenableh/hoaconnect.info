<script setup lang="ts">
/**
 * The band at the top of Money: the two questions a treasurer is actually
 * asked, neither of which the two existing total cards can answer.
 *
 *   Cash in and out by month — is the community living within its dues?
 *   Outstanding by age       — who hasn't paid, and for how long?
 *
 * The ageing chart is the one worth building. "Outstanding: $4,200" reads the
 * same whether it's this month's dues not yet due or a unit ninety days behind,
 * and those are completely different facts about a community. Buckets past due
 * are coloured as a problem rather than off the categorical ramp — that is the
 * chart telling you something, which is the whole point of drawing it.
 *
 * Both take data the page already loaded.
 *
 * MONEY IS A STRING HERE. Directus returns decimals as strings ("600.75"), so
 * every amount goes through num() before arithmetic — `+` on two of those
 * concatenates and the page silently reports $0.00 or a nonsense total. That
 * has bitten this codebase before.
 */
import { calendarDayOf } from "#core/shared/calendar-day";
interface ExpenseRow {
  id: string;
  status?: string | null;
  amount?: number | string | null;
  expense_date?: string | null;
  paid_date?: string | null;
}

const props = withDefaults(
  defineProps<{
    expenses: ExpenseRow[];
    loading?: boolean;
    /** The Money hub's summary: collected this month and by month (B.2 C2). */
    summary?: {
      collected?: { amount?: number } | null;
      months?: Array<{ key: string; label: string; amount: number }>;
      aging?: Record<"current" | "d1_30" | "d31_60" | "d61_90" | "d90_plus" | "outstanding" | "pastDue" | "pastDueCount", number>;
    } | null;
    /** A phone shows the figures strip; a page that already has one passes false. */
    phoneStats?: boolean;
  }>(),
  { phoneStats: true },
);

const num = (v: number | string | null | undefined): number => {
  const n = typeof v === "string" ? Number.parseFloat(v) : v;
  return Number.isFinite(n as number) ? (n as number) : 0;
};

const now = new Date();

const currency = (v: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(v);

// ---- Chart 1: cash in and out, by month ----
const MONTHS_BACK = 12;

const monthKeys = computed(() => {
  // The hub's months are the community's; the browser's calendar is only the fallback.
  const hub = props.summary?.months;
  if (hub?.length) {
    return hub.map((m) => ({ key: m.key, label: m.label }));
  }
  const out: { key: string; label: string }[] = [];
  for (let i = MONTHS_BACK - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      label: d.toLocaleDateString("en-US", { month: "short" }),
    });
  }
  return out;
});

const CASHFLOW_SERIES = [
  { key: "collected", label: "Collected", color: "var(--chart-1)" },
  { key: "spent", label: "Spent", color: "var(--chart-3)" },
];

const cashflow = computed(() => {
  const byMonth = new Map(monthKeys.value.map((m) => [m.key, { collected: 0, spent: 0 }]));
  for (const m of props.summary?.months ?? []) {
    const bucket = byMonth.get(m.key);
    if (bucket) bucket.collected = m.amount;
  }
  for (const e of props.expenses) {
    // Paid expenses only, dated paid_date ?? expense_date: Finances' money out
    // (books rule 4). An approved-but-unpaid bill hasn't left the account yet,
    // and this chart is about cash, not accruals.
    if (e.status != null && e.status !== "paid") continue;
    // Days, not moments: one dated the 1st is that month's, wherever the viewer is.
    const k = calendarDayOf(e.paid_date || e.expense_date)?.slice(0, 7) ?? null;
    const bucket = k ? byMonth.get(k) : null;
    if (bucket) bucket.spent += num(e.amount);
  }
  return monthKeys.value.map((m) => ({ label: m.label, ...byMonth.get(m.key)! }));
});

const hasCashflow = computed(() =>
  cashflow.value.some((m) => m.collected > 0 || m.spent > 0),
);

// ---- Chart 2: outstanding, by how overdue ----
// The hub's own aging (`summary.aging`, from `delinquencyAging`): the same open
// charges as Outstanding, every one of them, by the community's day.
const AGEING_SERIES = [
  { key: "amount", label: "Outstanding", color: "var(--chart-1)" },
];

const AGE_BUCKETS = [
  { key: "current", label: "Not yet due", color: CHART_STATUS_VARS.muted },
  { key: "d1_30", label: "1–30 days", color: "var(--chart-2)" },
  { key: "d31_60", label: "31–60 days", color: CHART_STATUS_VARS.warn },
  { key: "d61_90", label: "61–90 days", color: CHART_STATUS_VARS.severe },
  { key: "d90_plus", label: "90 days +", color: CHART_STATUS_VARS.bad },
] as const;

const ageing = computed(() => AGE_BUCKETS.map((b) => ({ label: b.label, color: b.color, amount: num(props.summary?.aging?.[b.key]) })));

const pastDueTotal = computed(() => num(props.summary?.aging?.pastDue));
const pastDueCount = computed(() => num(props.summary?.aging?.pastDueCount));
const hasOutstanding = computed(() => num(props.summary?.aging?.outstanding) > 0);

const collectedThisMonth = computed(() => num(props.summary?.collected?.amount));
</script>

<template>
  <div class="space-y-4">
    <AppStatBand class="grid gap-4 sm:grid-cols-2" :data-phone-hidden="phoneStats ? undefined : ''">
      <AppStatCard
        label="Collected"
        icon="lucide:trending-up"
        :value="currency(collectedThisMonth)"
        :loading="loading"
        description="This month"
      />
      <!-- No count while loading: "0 charges overdue" under a skeleton is a claim. -->
      <AppStatCard
        label="Past due"
        icon="lucide:alert-circle"
        :value="currency(pastDueTotal)"
        :loading="loading"
        :description="loading ? undefined : `${pastDueCount} charge${pastDueCount === 1 ? '' : 's'} overdue`"
      />
    </AppStatBand>

    <AppPhoneFold>
    <div class="grid gap-4 lg:grid-cols-2">
      <AppChartCard
        title="Cash in and out"
        hint="Collected against spent, by month"
        icon="lucide:bar-chart-3"
        :loading="loading"
        :empty="!hasCashflow"
        empty-title="No money has moved yet"
        empty-hint="Once a charge is paid or an expense recorded, the months fill in."
        :height="200"
      >
        <AppChartBars
          :data="cashflow"
          :series="CASHFLOW_SERIES"
          :stacked="false"
          :height="200"
          :format="currency"
        />
      </AppChartCard>

      <AppChartCard
        title="Outstanding by age"
        hint="How long the money has been owed"
        icon="lucide:hourglass"
        :loading="loading"
        :empty="!hasOutstanding"
        empty-title="Nothing outstanding"
        empty-hint="Every charge on the books has been paid."
        :height="200"
      >
        <!--
          One series, five bars, five colours: the bucket IS the category here,
          so the bar takes its colour from the row rather than from the series.
          Past-due buckets are on the status tokens, not the categorical ramp —
          red here means overdue, not "the fifth thing".
        -->
        <AppChartBars
          :data="ageing"
          :series="AGEING_SERIES"
          :height="200"
          :format="currency"
          :color-by-row="(row) => String(row.color)"
          hide-legend
        />
      </AppChartCard>
    </div>
    </AppPhoneFold>
  </div>
</template>
