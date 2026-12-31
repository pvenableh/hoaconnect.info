<script setup lang="ts">
// Financial reports tab for the Finances page. Pure aggregation lives in
// #core/shared/reporting/ledger (unit-tested); this component just adapts the
// already-loaded rows, renders the tables, and handles CSV export.
import type { PaymentRequest, PaymentExpense, HoaMember, HoaOrganization } from "#core/types/directus";
import { EXPENSE_CATEGORY_KEYS, expenseCategoryLabel } from "#core/shared/finance/categories";
import {
  incomeEntriesFromAllocations,
  entriesForFund,
  entriesSinceFundOpenings,
  expenseEntriesFromExpenses,
  transferEntriesForFund,
  loanEntriesFromMoney,
  summarize,
  monthlySeries,
  byCategory,
  mergeAging,
  type DelinquencyReport,
  openingBalanceFromFunds,
  toCsv,
  type LedgerEntry,
} from "#core/shared/reporting/ledger";
import type { LoanMoneyRow } from "#core/shared/loans/money";
import { fundBalances, fundCommitted, operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { buildFinancialReportDoc } from "#core/shared/reporting/report-pdf";
import { toast } from "vue-sonner";

const props = defineProps<{
  /** For the aging read: the receivables aging route, every open charge (B.2 O6). */
  orgId?: string | null;
  requests: PaymentRequest[];
  expenses: PaymentExpense[];
  members: HoaMember[];
  organization?: (Pick<HoaOrganization, "name"> & { name?: string | null }) | null;
  /** GET /api/org/funds/report: funds (with opening balances), allocations, done transfers, expense funds. */
  fundData?: {
    funds: Array<FundRow & { name: string }>;
    allocations: any[];
    transfers: any[];
    expenses: any[];
    /** Each charge's fund, so aging can follow the filter. */
    charges?: Array<{ id: string; fund: string | { id: string } | null }>;
    /** Online payment fees the community covered (D-4): Operating's money out, as ledger entries. */
    coveredFees?: LedgerEntry[];
    /** Bank loan money: in the balances, never income or spending. */
    loans?: LoanMoneyRow[];
  } | null;
}>();

// "as of" for aging — captured once on mount so the report is stable while open.
const asOf = ref(new Date().toISOString());

const range = ref<"12mo" | "all">("12mo");

// Cut-off month key for the 12-month window (inclusive of the current month).
const cutoffMonth = computed(() => {
  const d = new Date(asOf.value);
  d.setUTCMonth(d.getUTCMonth() - 11);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
});

// --- Funds ----------------------------------------------------------------
const funds = computed(() => props.fundData?.funds || []);
const operatingId = computed(() => operatingFundOf(funds.value));
const fundFilter = ref("");
const showFunds = computed(() => funds.value.length > 1);
const activeFund = computed(() => (showFunds.value ? fundFilter.value : ""));
const fundLabel = computed(() => funds.value.find((f) => f.id === activeFund.value)?.name || null);

// Income is what was allocated, when it landed (partial payments count, a
// refund nets); the fund report has already left out pending, failed and other-mode rows.
const requestTypes = computed(() => new Map((props.requests || []).map((r) => [String(r.id), r.request_type as string | null])));
const expenseFund = computed(() => new Map((props.fundData?.expenses || []).map((e: any) => [String(e.id), e.fund ?? null])));
const entries = computed(() => {
  const income = incomeEntriesFromAllocations(props.fundData?.allocations || [], requestTypes.value);
  const out = [
    ...expenseEntriesFromExpenses((props.expenses || []).map((e) => ({ ...e, fund: expenseFund.value.get(String(e.id)) ?? null }))),
    // Covered fees are Operating's money out in the balance, so in the report too (D-4).
    ...(props.fundData?.coveredFees || []),
    ...loanEntriesFromMoney(props.fundData?.loans || []),
  ];
  // One fund's report counts its done transfers in and out (all funds: they net to zero).
  const moved = transferEntriesForFund(props.fundData?.transfers || [], activeFund.value, operatingId.value);
  // Each entry dated before its own fund's opening balance is inside it.
  return entriesSinceFundOpenings(entriesForFund([...income, ...out, ...moved], activeFund.value, operatingId.value), funds.value, operatingId.value);
});

// Where the running balance starts: the chosen fund's, or every fund's summed
// for all funds (so the report closes on the sum of the fund balances), not
// the organization's. No funds → 0.
const opening = computed(() => openingBalanceFromFunds(funds.value, activeFund.value || null));

// Per-fund balance: cash only (paid expenses), with committed spending beside it.
const fundRows = computed(() => {
  if (!props.fundData || !showFunds.value) return [];
  const d = props.fundData;
  const committed = fundCommitted({ funds: d.funds, expenses: d.expenses });
  return fundBalances({ funds: d.funds, allocations: d.allocations, expenses: d.expenses, transfers: d.transfers, coveredFees: d.coveredFees || [], loans: d.loans || [] })
    .filter((b) => !activeFund.value || b.fundId === activeFund.value)
    .map((b) => ({ ...b, committed: committed.get(b.fundId) ?? 0 }));
});
const hasLoanMoney = computed(() => fundRows.value.some((f) => f.loanMoney));
const hasOpening = computed(
  () => !!opening.value.openingBalance || !!opening.value.openingBalanceAsOf
);

const summary = computed(() => summarize(entries.value, opening.value));

const series = computed(() => {
  const all = monthlySeries(entries.value, opening.value);
  if (range.value === "all") return all;
  return all.filter((m) => m.month >= cutoffMonth.value);
});

const incomeCats = computed(() => byCategory(entries.value, "in"));
const expenseCats = computed(() => byCategory(entries.value, "out"));

// --- Delinquency --------------------------------------------------------
// Read from the receivables aging route: every open charge, not this page's first
// two hundred, and the same figure the Money hub's Outstanding shows.
const NO_AGING: DelinquencyReport = { rows: [], totals: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, outstanding: 0 } };
const agingTables = ref<Array<{ fundId: string; report: DelinquencyReport }>>([]);
async function readAging() {
  if (!props.orgId) return;
  const res = await $fetch<{ funds: Array<{ fundId: string; report: DelinquencyReport }> }>("/api/org/receivables/aging", {
    query: { orgId: props.orgId, by: "member" },
  }).catch(() => null);
  agingTables.value = res?.funds ?? [];
}
onMounted(readAging);
watch(() => [props.orgId, props.requests?.length], readAging);

// Aging follows the fund filter: one fund's table (a charge with no fund is
// Operating's), or every fund's added up when no fund is picked.
const aging = computed<DelinquencyReport>(() => {
  if (!activeFund.value) return mergeAging(agingTables.value.map((t) => t.report));
  return agingTables.value.find((t) => t.fundId === activeFund.value)?.report ?? NO_AGING;
});

// --- Formatting ---------------------------------------------------------
const currency = (v?: number | null) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);
const monthLabel = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y!, (m! - 1), 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
};
const CAT_LABEL: Record<string, string> = {
  monthly_dues: "Monthly Dues", assessment: "Assessment", late_fee: "Late Fee",
  transfer_in: "Transfers in", transfer_out: "Transfers out",
};
// An expense category reads from the one list (core/shared/finance/categories.ts), so the six newer keys are never shown raw.
const catLabel = (c: string) => CAT_LABEL[c] || ((EXPENSE_CATEGORY_KEYS as readonly string[]).includes(c) ? expenseCategoryLabel(c) : c);
// UTC, like monthLabel: Directus date-only values ("2026-01-01") parse as UTC
// midnight, so formatting them locally renders the day before west of GMT.
const fdate = (d?: string | null) =>
  d
    ? new Date(d).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";

// --- CSV export ---------------------------------------------------------
const download = (filename: string, csv: string) => {
  if (!import.meta.client) return;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

const exportMonthly = () => {
  const csv = toCsv(
    ["Month", "Income", "Expense", "Net", "Running balance"],
    [
      // Lead with the opening balance so the CSV reconciles on its own.
      ...(hasOpening.value
        ? [[`Opening balance${opening.value.openingBalanceAsOf ? ` (${fdate(opening.value.openingBalanceAsOf)})` : ""}`, "", "", "", opening.value.openingBalance] as Array<string | number>]
        : []),
      ...series.value.map((m) => [monthLabel(m.month), m.income, m.expense, m.net, m.runningBalance]),
    ]
  );
  download("financial-summary.csv", csv);
};

const exportDelinquency = () => {
  const csv = toCsv(
    ["Member", "Current", "1–30", "31–60", "61–90", "90+", "Outstanding", "Oldest due"],
    aging.value.rows.map((r) => [
      r.memberName, r.current, r.d1_30, r.d31_60, r.d61_90, r.d90_plus, r.outstanding, r.oldestDueDate || "",
    ])
  );
  download(fundLabel.value ? `delinquency-aging-${fundLabel.value.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv` : "delinquency-aging.csv", csv);
};

// --- PDF export ---------------------------------------------------------
// The same numbers as the screen and the CSVs, as one printable document.
// jsPDF loads only on click (useReportPdf lazy-imports it).
const { busy: pdfBusy, downloadReportPdf } = useReportPdf();
const { read: readBrand } = useDocumentBrand(toRef(props, "orgId"));
const exportPdf = async () => {
  try {
    await downloadReportPdf(
      buildFinancialReportDoc({
        orgName: props.organization?.name,
        rangeLabel: range.value === "all" ? "All time" : "Last 12 months",
        generatedAt: new Date().toISOString(),
        funds: fundRows.value.map((f) => ({ ...f, name: f.name || "Fund" })),
        fundLabel: fundLabel.value,
        summary: summary.value,
        hasOpening: hasOpening.value,
        series: series.value,
        incomeCats: incomeCats.value,
        expenseCats: expenseCats.value,
        aging: aging.value,
        currency,
        monthLabel,
        catLabel,
        fdate,
      }),
      readBrand(),
    );
  } catch (e: any) {
    console.error("[reports] PDF export failed:", e);
    toast.error("Couldn't build the PDF — try again, or export CSV.");
  }
};

const AGING_COLS = [
  { key: "current", label: "Current" },
  { key: "d1_30", label: "1–30" },
  { key: "d31_60", label: "31–60" },
  { key: "d61_90", label: "61–90" },
  { key: "d90_plus", label: "90+" },
] as const;
</script>

<template>
  <div class="space-y-6">
    <div class="flex justify-end">
      <AppButton variant="outline" size="sm" class="rounded-md" :disabled="pdfBusy" data-testid="reports-export-pdf" @click="exportPdf">
        <Icon :name="pdfBusy ? 'lucide:loader-2' : 'lucide:file-down'" class="w-3.5 h-3.5 mr-1" :class="pdfBusy && 'animate-spin'" />
        PDF
      </AppButton>
    </div>
    <div v-if="showFunds" class="flex items-center gap-2 justify-end">
      <label for="reports-fund" class="text-xs uppercase tracking-wide t-text-muted">Fund</label>
      <select id="reports-fund" v-model="fundFilter" class="rounded-md border border-black/10 dark:border-white/15 bg-transparent px-3 py-1 text-sm" data-testid="reports-fund-filter">
        <option value="">All funds</option>
        <option v-for="f in funds" :key="f.id" :value="f.id">{{ f.name }}</option>
      </select>
    </div>
    <!-- Summary -->
    <div class="grid grid-cols-2 gap-4" :class="hasOpening ? 'md:grid-cols-5' : 'md:grid-cols-4'">
      <div class="ios-card p-5">
        <p class="text-xs uppercase tracking-wide t-text-muted">Income</p>
        <p class="text-2xl font-semibold tabular-nums text-emerald-600 mt-1">{{ currency(summary.totalIncome) }}</p>
      </div>
      <div class="ios-card p-5">
        <p class="text-xs uppercase tracking-wide t-text-muted">Expenses</p>
        <p class="text-2xl font-semibold tabular-nums text-red-600 mt-1">{{ currency(summary.totalExpense) }}</p>
      </div>
      <div class="ios-card p-5">
        <p class="text-xs uppercase tracking-wide t-text-muted">Net</p>
        <p class="text-2xl font-semibold tabular-nums mt-1" :class="summary.net >= 0 ? 'text-emerald-600' : 'text-red-600'">
          {{ currency(summary.net) }}
        </p>
        <p v-if="summary.loanMoney" class="text-[11px] t-text-muted mt-0.5">Not counted: {{ currency(summary.loanMoney) }} of loan money, less principal repaid</p>
      </div>
      <div v-if="hasOpening" class="ios-card p-5">
        <p class="text-xs uppercase tracking-wide t-text-muted">Balance</p>
        <p class="text-2xl font-semibold tabular-nums mt-1" :class="summary.closingBalance >= 0 ? 't-text' : 'text-red-600'">
          {{ currency(summary.closingBalance) }}
        </p>
        <p class="text-[11px] t-text-muted mt-0.5">Opening {{ currency(summary.openingBalance) }}</p>
      </div>
      <div class="ios-card p-5">
        <p class="text-xs uppercase tracking-wide t-text-muted">Outstanding</p>
        <p class="text-2xl font-semibold tabular-nums t-text mt-1">{{ currency(aging.totals.outstanding) }}</p>
      </div>
    </div>

    <!-- Balance by fund -->
    <div v-if="fundRows.length" class="ios-card overflow-hidden" data-testid="reports-fund-balances">
      <div class="px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.08]">
        <h3 class="font-semibold t-text">Balance by fund</h3>
        <p class="text-xs t-text-muted">Cash only: paid expenses. Committed is spending submitted or approved but not yet paid.</p>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="border-b border-black/[0.06] dark:border-white/[0.08]">
              <th class="text-left py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Fund</th>
              <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Opening</th>
              <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">In</th>
              <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Out</th>
              <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Transfers</th>
              <th v-if="hasLoanMoney" class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Loan money, less principal repaid</th>
              <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Balance</th>
              <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Committed</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="f in fundRows" :key="f.fundId" class="border-b border-black/[0.04] dark:border-white/[0.05] last:border-0">
              <td class="py-2.5 px-4 t-text whitespace-nowrap">
                {{ f.name }}
                <span v-if="f.target" class="text-xs t-text-muted">· target {{ currency(f.target) }}</span>
              </td>
              <td class="py-2.5 px-4 text-right tabular-nums t-text-muted">{{ currency(f.opening) }}</td>
              <td class="py-2.5 px-4 text-right tabular-nums text-emerald-600">{{ currency(f.moneyIn) }}</td>
              <td class="py-2.5 px-4 text-right tabular-nums text-red-600">{{ currency(f.moneyOut) }}</td>
              <td class="py-2.5 px-4 text-right tabular-nums t-text-muted">{{ currency(f.transfersIn - f.transfersOut) }}</td>
              <td v-if="hasLoanMoney" class="py-2.5 px-4 text-right tabular-nums t-text-muted">{{ currency(f.loanMoney) }}</td>
              <td class="py-2.5 px-4 text-right tabular-nums font-semibold" :class="f.balance >= 0 ? 't-text' : 'text-red-600'">{{ currency(f.balance) }}</td>
              <td class="py-2.5 px-4 text-right tabular-nums t-text-muted">{{ f.committed ? currency(f.committed) : "—" }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Monthly summary -->
    <div class="ios-card overflow-hidden">
      <div class="flex items-center justify-between gap-2 px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.08]">
        <h3 class="font-semibold t-text">Monthly summary</h3>
        <div class="flex items-center gap-1.5">
          <div class="flex gap-1.5">
            <button
              v-for="opt in [{ key: '12mo', label: 'Last 12 mo' }, { key: 'all', label: 'All time' }]"
              :key="opt.key"
              @click="range = opt.key as any"
              class="filter-pill px-2.5 py-1"
              :class="{ 'filter-pill--active': range === opt.key }"
            >{{ opt.label }}</button>
          </div>
          <AppButton variant="outline" size="sm" class="rounded-md" :disabled="!series.length" @click="exportMonthly">
            <Icon name="lucide:download" class="w-3.5 h-3.5 mr-1" /> CSV
          </AppButton>
        </div>
      </div>
      <table class="w-full text-sm">
        <thead>
          <tr class="border-b border-black/[0.06] dark:border-white/[0.08]">
            <th class="text-left py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Month</th>
            <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Income</th>
            <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Expense</th>
            <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Net</th>
            <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Balance</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="hasOpening" class="border-b border-black/[0.04] dark:border-white/[0.05] bg-black/[0.02] dark:bg-white/[0.03]">
            <td class="py-2.5 px-4 t-text-muted">
              Opening balance
              <span v-if="opening.openingBalanceAsOf" class="text-xs">· {{ fdate(opening.openingBalanceAsOf) }}</span>
            </td>
            <td class="py-2.5 px-4 text-right t-text-muted">—</td>
            <td class="py-2.5 px-4 text-right t-text-muted">—</td>
            <td class="py-2.5 px-4 text-right t-text-muted">—</td>
            <td class="py-2.5 px-4 text-right tabular-nums font-semibold t-text">{{ currency(summary.openingBalance) }}</td>
          </tr>
          <tr v-if="!series.length">
            <td colspan="5" class="py-10 text-center t-text-muted">No financial activity in this range.</td>
          </tr>
          <tr v-for="m in series" :key="m.month" class="border-b border-black/[0.04] dark:border-white/[0.05] last:border-0">
            <td class="py-2.5 px-4 t-text">{{ monthLabel(m.month) }}</td>
            <td class="py-2.5 px-4 text-right tabular-nums text-emerald-600">{{ currency(m.income) }}</td>
            <td class="py-2.5 px-4 text-right tabular-nums text-red-600">{{ currency(m.expense) }}</td>
            <td class="py-2.5 px-4 text-right tabular-nums font-medium" :class="m.net >= 0 ? 'text-emerald-600' : 'text-red-600'">{{ currency(m.net) }}</td>
            <td class="py-2.5 px-4 text-right tabular-nums font-semibold t-text">{{ currency(m.runningBalance) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Category breakdowns -->
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div class="ios-card p-5 space-y-3">
        <h3 class="font-semibold t-text">Income by type</h3>
        <p v-if="!incomeCats.length" class="text-sm t-text-muted py-4">No income recorded yet.</p>
        <div v-for="c in incomeCats" :key="c.category" class="space-y-1">
          <div class="flex justify-between text-sm">
            <span class="t-text-muted">{{ catLabel(c.category) }}</span>
            <span class="font-medium tabular-nums t-text">{{ currency(c.total) }}</span>
          </div>
          <div class="w-full bg-black/[0.05] dark:bg-white/[0.06] rounded-full h-1.5">
            <div class="bg-emerald-500 h-1.5 rounded-full" :style="{ width: `${Math.round(c.share * 100)}%` }" />
          </div>
        </div>
      </div>
      <div class="ios-card p-5 space-y-3">
        <h3 class="font-semibold t-text">Expenses by category</h3>
        <p v-if="!expenseCats.length" class="text-sm t-text-muted py-4">No expenses recorded yet.</p>
        <div v-for="c in expenseCats" :key="c.category" class="space-y-1">
          <div class="flex justify-between text-sm">
            <span class="t-text-muted">{{ catLabel(c.category) }}</span>
            <span class="font-medium tabular-nums t-text">{{ currency(c.total) }}</span>
          </div>
          <div class="w-full bg-black/[0.05] dark:bg-white/[0.06] rounded-full h-1.5">
            <div class="bg-red-500 h-1.5 rounded-full" :style="{ width: `${Math.round(c.share * 100)}%` }" />
          </div>
        </div>
      </div>
    </div>

    <!-- Delinquency aging -->
    <div class="ios-card overflow-hidden">
      <div class="flex items-center justify-between gap-2 px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.08]">
        <div>
          <h3 class="font-semibold t-text">Delinquency aging<template v-if="fundLabel"> — {{ fundLabel }}</template></h3>
          <p class="text-xs t-text-muted">Unpaid charges by days past due, as of {{ fdate(asOf) }}{{ showFunds ? ", across all funds" : "" }}.</p>
        </div>
        <AppButton variant="outline" size="sm" class="rounded-md" :disabled="!aging.rows.length" @click="exportDelinquency">
          <Icon name="lucide:download" class="w-3.5 h-3.5 mr-1" /> CSV
        </AppButton>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="border-b border-black/[0.06] dark:border-white/[0.08]">
              <th class="text-left py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Member</th>
              <th v-for="col in AGING_COLS" :key="col.key" class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">{{ col.label }}</th>
              <th class="text-right py-2.5 px-4 text-xs font-medium uppercase tracking-wide t-text-muted">Total</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!aging.rows.length">
              <td :colspan="AGING_COLS.length + 2" class="py-10 text-center t-text-muted">No outstanding balances. 🎉</td>
            </tr>
            <tr v-for="r in aging.rows" :key="r.memberId" class="border-b border-black/[0.04] dark:border-white/[0.05] last:border-0">
              <td class="py-2.5 px-4 t-text whitespace-nowrap">{{ r.memberName }}</td>
              <td
                v-for="col in AGING_COLS"
                :key="col.key"
                class="py-2.5 px-4 text-right tabular-nums"
                :class="col.key === 'd90_plus' && r[col.key] > 0 ? 'text-red-600 font-medium' : 't-text-muted'"
              >{{ r[col.key] ? currency(r[col.key]) : "—" }}</td>
              <td class="py-2.5 px-4 text-right tabular-nums font-semibold t-text">{{ currency(r.outstanding) }}</td>
            </tr>
          </tbody>
          <tfoot v-if="aging.rows.length">
            <tr class="border-t border-black/[0.08] dark:border-white/[0.1]">
              <td class="py-2.5 px-4 font-medium t-text">Total</td>
              <td v-for="col in AGING_COLS" :key="col.key" class="py-2.5 px-4 text-right tabular-nums font-medium t-text">{{ currency(aging.totals[col.key]) }}</td>
              <td class="py-2.5 px-4 text-right tabular-nums font-bold t-text">{{ currency(aging.totals.outstanding) }}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  </div>
</template>
