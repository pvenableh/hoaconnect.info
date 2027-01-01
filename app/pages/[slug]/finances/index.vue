<script setup lang="ts">
/**
 * Finances (docs/plan-finance-dashboard.md §2, docs/spec-finance-dashboard.md):
 * four numbers and three charts, one page for everyone who may open it. The
 * server decides what each viewer gets (GET /api/org/money/finances); this page
 * draws the answer and hides nothing itself. Two controls (year, fund), the
 * category/vendor switch, tap a month, tap a row for its expenses, CSV, print.
 */
import { toast } from "vue-sonner";
import { financesCsv } from "#core/shared/finance/finances-csv";
import { gapText, periodWords, sourceLines, totalsLine } from "#core/shared/finance/source-words";
import { fiscalYearLabel, yearSourceTag, type FinancesAnswer } from "#core/shared/reporting/finances";
import { formatDay } from "#core/shared/ledger/entries";
import { failureReason } from "#core/shared/failure-reason";
import ExpenseList from "~/components/Finances/ExpenseList.vue";
import MonthCheckLine from "~/components/Finances/MonthCheckLine.vue";
import QuestionsLine from "~/components/Finances/QuestionsLine.vue";
import MonthSheet from "~/components/Finances/MonthSheet.vue";
import SpendingGlance from "~/components/Finances/SpendingGlance.vue";
import WhereItWent from "~/components/Finances/WhereItWent.vue";
import YearCompare from "~/components/Finances/YearCompare.vue";
import PaymentFiles from "~/components/Finances/PaymentFiles.vue";
import LoanCard from "~/components/Finances/Loan/LoanCard.vue";
import LoanWarningLine from "~/components/Finances/Loan/LoanWarningLine.vue";
import type { LoanCardData } from "#core/server/utils/finance-loans";
import { money } from "~/components/Finances/money";

definePageMeta({ middleware: ["nav-gate", "subscription"], layout: "auth" });

type Answer = FinancesAnswer & { position: { cash: number; cashSource: 'bank' | 'books'; duesOwed: number; billsToPay: number; leaves: number } | null; booksStart: string | null; beforeStart: boolean; canTypeMonths: boolean; loans?: LoanCardData[]; loanPrincipal?: number };

const { selectedOrgId } = await useSelectedOrg();
const { isAdminOfCurrentDomain } = useCurrentDomainAccess();

/** Null until picked: the server answers the current year, all funds, year to date. Past Years links here with `?year=`. */
const year = ref<number | null>(Number(useRoute().query.year) || null);
const fund = ref<string | null>(null);
const month = ref<string | null>(null);
const view = ref<"category" | "vendor">("category");
const picked = ref<string | null>(null);

const query = () => ({
  orgId: selectedOrgId.value,
  ...(year.value ? { year: year.value } : {}),
  ...(fund.value ? { fund: fund.value } : {}),
  ...(month.value ? { month: month.value } : {}),
});

const { data: answer, status, error, refresh } = await useAsyncData(
  () => `finances-${selectedOrgId.value}-${year.value}-${fund.value}-${month.value}`,
  () => (selectedOrgId.value ? $fetch<Answer>("/api/org/money/finances", { query: query() }) : Promise.resolve(null)),
  { server: false, watch: [selectedOrgId, year, fund, month] },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
// The last answer stays up while the next year, fund or month loads: the page does not blank and the control keeps its focus.
const data = shallowRef<Answer | null>(answer.value ?? null);
watch(answer, (a) => {
  if (a) data.value = a;
});

// The tapped row's expenses: the same route, asked for its lines.
const { data: lines, error: linesError, refresh: refreshLines } = await useAsyncData(
  () => `finances-lines-${selectedOrgId.value}-${year.value}-${fund.value}-${month.value}-${view.value}-${picked.value}`,
  async () =>
    picked.value && selectedOrgId.value
      ? (await $fetch<Answer>("/api/org/money/finances", { query: { ...query(), [view.value === "vendor" ? "vendor" : "category"]: picked.value } })).lines
      : null,
  { server: false, watch: [picked, view, year, fund, month] },
);
watch([year, fund, month, view, selectedOrgId], () => (picked.value = null));
watch(selectedOrgId, () => {
  year.value = fund.value = month.value = null;
  data.value = null;
});

const board = computed(() => data.value?.viewer === "board");
// Statements from the fund ledger (spec-month-close §6): offered only when the route answers, so with FUND_LEDGER off no entry shows.
const { buildOrgPath } = useOrgNavigation();
const { data: probe } = await useAsyncData(
  () => `ledger-statements-on-${selectedOrgId.value}`,
  () =>
    selectedOrgId.value
      ? $fetch<{ on: boolean; manage?: boolean }>("/api/org/money/ledger-statements", { query: { orgId: selectedOrgId.value, probe: 1 } }).then((r) => r, () => null)
      : Promise.resolve(null),
  { server: false, watch: [selectedOrgId] },
);
const statementsOn = computed(() => !!probe.value?.on);
const oversightOn = computed(() => !!probe.value?.manage);
const fourth = computed(() => {
  const b = data.value?.budget;
  if (!b) return null;
  const k = data.value!.period.kind;
  return {
    label: k === "month" ? "Budget for the month" : k === "year" ? "Budget for the year" : "Budget to date",
    value: money(b.expense),
    note: b.status === "on" ? "on budget" : `${money(Math.abs(b.difference))} ${b.status}`,
    draft: b.draft,
  };
});
/** The month the figures on screen are for (the one asked for may still be loading). */
const shownMonth = computed(() => data.value?.period.month ?? null);
const monthName = computed(() => data.value?.months.find((m) => m.month === shownMonth.value)?.label ?? "");
// Twelve labels do not fit across a phone: initials there (the table below keeps the names).
const narrow = useMediaQuery("(max-width: 639px)");
const chartData = computed(() => (data.value?.months ?? []).map((m) => ({ label: narrow.value ? m.label.slice(0, 1) : m.label, month: m.month, income: m.income, expense: m.expense })));
const pickedTitle = computed(() => {
  const d = data.value;
  if (!d || !picked.value) return "";
  const what = view.value === "vendor" ? (d.byVendor?.find((v) => v.key === picked.value)?.name ?? "Vendor") : (d.byCategory.find((c) => c.category === picked.value)?.label ?? picked.value);
  return `${what} · ${shownMonth.value ? monthName.value : d.yearLabel}`;
});
/** What was paid ahead in the picked category. */
const pickedNotes = computed(() => (view.value === "category" ? (data.value?.prepaid ?? []).filter((p) => p.category === picked.value).map((p) => p.note) : []));
/** The picked vendor's own page, all years; the groups have none. */
const pickedVendor = computed(() => (view.value === "vendor" ? (data.value?.byVendor?.find((v) => v.key === picked.value)?.vendorId ?? null) : null));
// Where each month's figures come from, and where the balances do not meet.
const sources = computed(() => (data.value ? sourceLines(data.value) : []));
const sourcesNote = computed(() => (data.value ? totalsLine(data.value) : null));
const fromStatementsOnly = computed(() => data.value?.yearSources[data.value.year]?.join() === "statements");
const typing = ref(false);
const { getAuthUrl } = useDirectusFiles();
// A past year has no vendors: leave a vendor view that is no longer there.
watch(data, (d) => {
  if (d && !d.byVendor && view.value === "vendor") view.value = "category";
});
// Why the months before a fund opened read $0. One date for every fund is the usual case.
const openingNote = computed(() => {
  const o = data.value?.openings ?? [];
  if (!o.length) return "";
  if (o.every((f) => f.date === o[0]!.date) && (o.length === 1 ? data.value!.funds.length === 1 || !!data.value!.fund : o.length === data.value!.funds.length)) return `Money before ${formatDay(o[0]!.date)} is in the opening balance.`;
  return o.map((f) => `${f.name}: money before ${formatDay(f.date)} is in the opening balance.`).join(" ");
});
const cameFrom = computed(() => (data.value?.incomeByType ?? []).filter((i) => i.total));
const period = computed(() => (data.value ? `${formatDay(data.value.period.start)} to ${formatDay(data.value.period.end)}` : ""));

function pickMonth(key: string) {
  month.value = month.value === key ? null : key;
}
function togglePicked(key: string) {
  picked.value = picked.value === key ? null : key;
}

function download() {
  if (!data.value) return;
  try {
    const url = URL.createObjectURL(new Blob([financesCsv(data.value)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `finances-${data.value.year}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    toast.error(failureReason(e, "Couldn't make the file. Try again."));
  }
}

const more = computed(() => [
  { label: "Compare Years", icon: "lucide:chart-no-axes-combined", testid: "finances-compare-years", onSelect: () => navigateTo(buildOrgPath("/finances/compare")) },
  ...(statementsOn.value ? [{ label: "Statements", icon: "lucide:file-spreadsheet", testid: "finances-statements", onSelect: () => navigateTo(buildOrgPath("/finances/statements")) }] : []),
  ...(statementsOn.value ? [{ label: "Year End", icon: "lucide:calendar-check", testid: "finances-year-end", onSelect: () => navigateTo(buildOrgPath("/finances/year-end")) }] : []),
  ...(oversightOn.value ? [{ label: "Who Can See the Books", icon: "lucide:key-round", testid: "finances-books-access", onSelect: () => navigateTo(buildOrgPath("/finances/books-access")) }] : []),
  ...(data.value?.canTypeMonths ? [{ label: "Type Monthly Totals", icon: "lucide:calendar-plus", testid: "finances-type-months", onSelect: () => (typing.value = true) }] : []),
  ...(data.value?.viewer === "board" ? [{ label: "Bank Loans", icon: "lucide:landmark", testid: "finances-loans", onSelect: () => navigateTo(buildOrgPath("/finances/loans")) }] : []),
  { label: "Download CSV", icon: "lucide:download", testid: "finances-csv", onSelect: download },
  { label: "Print", icon: "lucide:printer", testid: "finances-print", onSelect: () => window.print() },
]);
const signed = (n: number) => `${n < 0 ? "−" : ""}${money(Math.abs(n))}`;
const selectClass = "px-3 py-2 border rounded-md bg-background text-sm";
</script>

<template>
  <div class="min-h-screen t-bg t-text finances-page">
    <PageContainer class="space-y-4">
      <AppPageHeader title="Finances" description="Where the money came from and where it went." :more="more" />

      <div v-if="pending && !data" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading Finances" />
      </div>
      <!-- A seat with rights over the books and no money page (an accountant, a manager checking months): the books' own landing. -->
      <template v-else-if="!data && !pending && statementsOn && selectedOrgId">
        <MonthCheckLine :org-id="selectedOrgId" />
        <section class="ios-card divide-y" aria-label="The books" data-testid="finances-books-landing">
          <NuxtLink :to="buildOrgPath('/finances/statements')" class="flex items-center gap-3 p-4" data-testid="landing-statements">
            <Icon name="lucide:file-spreadsheet" class="w-5 h-5 t-text-muted" aria-hidden="true" />
            <span class="flex-1"><span class="type-card block">Statements</span><span class="type-meta">The year's reports, the journal file and the year-end pack.</span></span>
            <Icon name="lucide:chevron-right" class="w-4 h-4 t-text-muted" aria-hidden="true" />
          </NuxtLink>
          <NuxtLink :to="buildOrgPath('/finances/year-end')" class="flex items-center gap-3 p-4" data-testid="landing-year-end">
            <Icon name="lucide:calendar-check" class="w-5 h-5 t-text-muted" aria-hidden="true" />
            <span class="flex-1"><span class="type-card block">Year End</span><span class="type-meta">Bills not yet paid, year-end changes, and closing the year.</span></span>
            <Icon name="lucide:chevron-right" class="w-4 h-4 t-text-muted" aria-hidden="true" />
          </NuxtLink>
        </section>
      </template>
      <FinancesUnavailable v-else-if="(error && !pending) || !data" icon="lucide:chart-column" title="Finances isn't available" :error="error" :back-home="false" @retry="refresh()" />

      <template v-else>
        <div class="flex flex-wrap items-center gap-3 finances-controls">
          <label class="flex items-center gap-2 text-sm t-text-muted">
            Year
            <select :value="data.year" :class="selectClass" data-testid="finances-year" @change="year = Number(($event.target as HTMLSelectElement).value)">
              <option v-for="y in data.years" :key="y" :value="y">{{ fiscalYearLabel(y, data.startMonth) }}{{ yearSourceTag(data, y) ? ` · ${yearSourceTag(data, y)}` : "" }}</option>
            </select>
          </label>
          <label v-if="data.funds.length > 1" class="flex items-center gap-2 text-sm t-text-muted">
            Fund
            <select :value="data.fund ?? ''" :class="selectClass" data-testid="finances-fund" @change="fund = ($event.target as HTMLSelectElement).value || null">
              <option value="">{{ board ? "All funds" : "All funds shown" }}</option>
              <option v-for="f in data.funds" :key="f.id" :value="f.id">{{ f.name }}</option>
            </select>
          </label>
          <AppButton v-if="data.canTypeMonths && data.totalsOnly && !fromStatementsOnly" variant="outline" @click="typing = true">Type Monthly Totals</AppButton>
        </div>

        <MonthCheckLine v-if="board && selectedOrgId" :org-id="selectedOrgId" />
        <QuestionsLine v-if="selectedOrgId" :org-id="selectedOrgId" :board="board" />
        <LoanWarningLine v-if="board && data.loans && selectedOrgId" :org-id="selectedOrgId" />

        <section v-if="data.position" class="ios-card p-4 grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Where things stand today" data-testid="finances-position">
          <div>
            <p class="type-micro">{{ data.position.cashSource === "bank" ? "Cash at the bank" : "Cash on the books" }}</p>
            <p class="text-xl font-semibold tabular-nums" data-testid="finances-position-cash">{{ signed(data.position.cash) }}</p>
          </div>
          <div>
            <p class="type-micro">Dues owed</p>
            <p class="text-xl font-semibold tabular-nums" data-testid="finances-position-dues">{{ signed(data.position.duesOwed) }}</p>
          </div>
          <div>
            <p class="type-micro">Bills to pay</p>
            <p class="text-xl font-semibold tabular-nums" data-testid="finances-position-bills">{{ signed(data.position.billsToPay) }}</p>
          </div>
          <div>
            <p class="type-micro">What that leaves</p>
            <p class="text-xl font-semibold tabular-nums" data-testid="finances-position-leaves">{{ signed(data.position.leaves) }}</p>
            <p class="type-meta">Cash, plus dues owed, less bills to pay. As of today.</p>
          </div>
        </section>

        <p v-if="data.beforeStart" class="ios-card p-4 type-body" data-testid="finances-before-start">
          Your books in HOA Connect start {{ formatDay(data.booksStart) }}. Nothing from before then is shown.
        </p>
        <template v-else>
          <p v-if="data.quickbooksLeads" class="type-meta" data-testid="finances-quickbooks">
            Spending shown is what's recorded in HOA Connect; your books are in QuickBooks.
          </p>

          <section class="ios-card p-4 grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Totals" data-testid="finances-numbers">
            <div>
              <p class="type-micro">Money in</p>
              <p class="text-xl font-semibold tabular-nums">{{ money(data.moneyIn) }}</p>
            </div>
            <div>
              <p class="type-micro">Money out</p>
              <p class="text-xl font-semibold tabular-nums">{{ money(data.moneyOut) }}</p>
            </div>
            <div>
              <p class="type-micro">Net</p>
              <p class="text-xl font-semibold tabular-nums">{{ data.net > 0 ? "+" : data.net < 0 ? "−" : "" }}{{ money(Math.abs(data.net)) }}</p>
            </div>
            <div v-if="fourth">
              <p class="type-micro">{{ fourth.label }}<span v-if="fourth.draft" class="text-warning"> · Draft, for the board</span></p>
              <p class="text-xl font-semibold tabular-nums">{{ fourth.value }}</p>
              <p class="type-meta">{{ fourth.note }}</p>
            </div>
          </section>
          <p v-if="data.loanPrincipal" class="type-meta tabular-nums" data-testid="finances-loan-principal">{{ money(data.loanPrincipal) }} of loan principal repaid is not counted here.</p>
          <div v-if="data.loans" class="grid gap-4 lg:grid-cols-2" data-testid="finances-loan-cards">
            <LoanCard v-for="(loan, n) in data.loans" :key="loan.id ?? n" :loan="loan">
              <AppButton v-if="loan.id" as-child variant="outline" size="sm"><NuxtLink :to="buildOrgPath(`/finances/loans/${loan.id}`)">See the Loan</NuxtLink></AppButton>
            </LoanCard>
          </div>
          <div v-if="sources.length" class="space-y-0.5" data-testid="finances-source">
            <p v-for="l in sources" :key="l.months" class="type-meta"><span class="font-medium t-text">{{ l.months }}:</span> {{ l.words }}</p>
            <p v-if="sourcesNote" class="type-meta">{{ sourcesNote }}</p>
          </div>
          <ul v-if="data.gaps.length" class="space-y-1" data-testid="finances-gaps">
            <li v-for="g in data.gaps" :key="g.to" class="type-meta flex items-start gap-2 !text-warning">
              <Icon name="lucide:triangle-alert" class="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
              <span>{{ gapText(g) }}</span>
            </li>
          </ul>
          <p class="type-meta">{{ periodWords(data) }} · {{ period }}</p>
          <p v-if="openingNote" class="type-meta" data-testid="finances-opening">{{ openingNote }}</p>

          <SpendingGlance :data="data" />

          <section class="ios-card p-4 space-y-2" aria-labelledby="fin-months">
            <div class="flex items-center justify-between gap-3">
              <h2 id="fin-months" class="type-card">By month</h2>
              <AppButton v-if="month" variant="link" size="sm" data-testid="finances-show-year" @click="month = null">Show the year</AppButton>
            </div>
            <AppChartBars
              :data="chartData"
              :series="[{ key: 'income', label: 'Money in', color: 'var(--finances-in)' }, { key: 'expense', label: 'Money out', color: 'var(--chart-3)' }]"
              :stacked="false"
              :height="180"
              :format="money"
              @select="(row) => pickMonth(String(row.month))"
            />
            <p class="type-meta finances-no-print">Tap a month to show just that month.</p>
            <!-- The chart for a keyboard or a screen reader: each month's figures, and a button that shows on focus and does what a tap on its bars does. -->
            <table class="sr-only focus-within:not-sr-only tabular-nums [&_td]:pr-4">
              <caption class="text-left whitespace-nowrap">Money in and out by month</caption>
              <tbody>
                <tr v-for="m in data.months" :key="m.month"><th scope="row"><AppButton variant="link" size="sm" :aria-pressed="shownMonth === m.month" :aria-label="`Show only ${m.label}`" @click="pickMonth(m.month)">{{ m.label }}</AppButton></th><td>in {{ money(m.income) }}</td><td>out {{ money(m.expense) }}</td></tr>
              </tbody>
            </table>
          </section>

          <section v-if="data.typedMonths" class="ios-card p-4 space-y-1" aria-labelledby="fin-typed" data-testid="finances-typed-months">
            <h2 id="fin-typed" class="type-card">Closing balances</h2>
            <p class="type-meta">From the bank statement for each month the board typed.</p>
            <ul class="divide-y divide-[var(--theme-divider)]">
              <li v-for="m in data.typedMonths" :key="m.month" class="flex items-baseline gap-3 py-2 type-body">
                <span class="flex-1">{{ m.label }}</span>
                <a v-if="m.statement" :href="getAuthUrl(m.statement)" target="_blank" rel="noopener" class="type-meta underline" :aria-label="`Open the ${m.label} statement`">Statement</a>
                <span class="tabular-nums">{{ m.closingBalance < 0 ? "−" : "" }}{{ money(Math.abs(m.closingBalance)) }}</span>
              </li>
            </ul>
          </section>

          <WhereItWent v-model:view="view" :data="data" :picked="picked" :can-tidy="isAdminOfCurrentDomain" @select="togglePicked" />
          <ExpenseList v-if="picked" :title="pickedTitle" :lines="lines ?? null" :totals-only="data.totalsOnly" :show-vendor="board || !!lines?.some((l) => l.vendor)" :board="board" :vendor-id="pickedVendor" :notes="pickedNotes" :error="linesError ? failureReason(linesError, 'Couldn\'t load these expenses.') : null" @close="picked = null" @retry="refreshLines()" />

          <PaymentFiles v-if="selectedOrgId" :org-id="selectedOrgId" :year="data.year" :month="shownMonth" :fund="data.fund ?? null" :board="board" />

          <YearCompare :data="data" />
          <NuxtLink :to="buildOrgPath('/finances/compare')" class="ios-card p-4 flex items-center gap-3 finances-no-print" data-testid="finances-compare-link">
            <span class="flex-1"><span class="type-card block">Compare Years</span><span class="type-meta">Each year's budget beside what was spent, by category and vendor.</span></span>
            <Icon name="lucide:chevron-right" class="w-4 h-4 t-text-muted" aria-hidden="true" />
          </NuxtLink>

          <section v-if="cameFrom.length" class="ios-card p-4 space-y-1" aria-labelledby="fin-came">
            <h2 id="fin-came" class="type-card">Where it came from</h2>
            <p class="type-body" data-testid="finances-came-from">
              <template v-for="(i, n) in cameFrom" :key="i.key">{{ n ? " · " : "" }}{{ i.label }} <span class="tabular-nums">{{ money(i.total) }}</span></template>
            </p>
          </section>
        </template>
      </template>
      <MonthSheet v-if="data?.canTypeMonths && selectedOrgId" v-model:open="typing" :org-id="selectedOrgId" @saved="refresh()" />
    </PageContainer>
  </div>
</template>

<style>
.finances-page {
  --finances-in: var(--chart-1);
}
/* On paper: the numbers and charts without the app around them, dark text whatever the theme. Keyed to this
   page being on screen, as a page's styles stay loaded after it is left. */
@media print {
  body:has(.finances-page) {
    --theme-text-primary: black;
    --theme-text-secondary: black;
    --theme-text-tertiary: dimgray;
    --theme-text-muted: dimgray;
    --foreground: black;
    --theme-bg-tertiary: gainsboro;
    --theme-border: gainsboro;
    --warning: black;
    color: black;
  }
  body:has(.finances-page),
  body:has(.finances-page) .ui-kit {
    background: white;
  }
  body:has(.finances-page) :is(.app-nav, .app-rail, .app-slide-over-stack, .page-title button),
  .finances-page :is(.finances-controls, .finances-no-print, button:not(.bar-row), a:not(.bar-row)) {
    display: none;
  }
  .finances-page {
    background: white;
    print-color-adjust: exact;
  }
  .finances-page .ios-card {
    background: white;
    box-shadow: none;
    border: 1px solid gainsboro;
    break-inside: avoid;
  }
}
</style>
