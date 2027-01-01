<script setup lang="ts">
/**
 * Money › Budget (docs/plan-finance-dashboard.md §5a): one budget per fiscal
 * year and fund, an amount per category. Start from last year's spending, last
 * year's budget or blank; edit; adopt with the PDF. After adopting, an edit
 * asks when it changed and why: the budget keeps the old figures, and so does
 * the Community Ledger (docs/spec-finance-dashboard.md §10).
 */
import { toast } from "vue-sonner";
import type { BudgetLine, BudgetSource } from "#core/shared/finance/budget";
import { currentPayerCents, feeEstimateSentence, wholeDollarsUp, type FeeEstimate } from "#core/shared/billing/fee-estimate";
import type { FeePayer } from "#core/shared/billing/fee-settings";
import { formatDay } from "#core/shared/ledger/entries";
import { failureReason } from "#core/shared/failure-reason";
import BudgetMonths from "~/components/Finance/BudgetMonths.vue";
import BudgetTable from "~/components/Finance/BudgetTable.vue";
import { fiscalYearRange } from "#core/shared/finance/reports";
import { cents as usd } from "~/components/Finances/Loan/words";
import { money } from "~/components/Finances/money";
import BudgetChangeSheet, { type BudgetChange } from "~/components/Finance/BudgetChangeSheet.vue";
import type { BudgetVersion } from "#core/shared/finance/budget-versions";
import BudgetAdoptSheet from "~/components/Finance/BudgetAdoptSheet.vue";

interface Budget {
  id: string;
  fundId: string | null;
  state: "draft" | "adopted";
  adoptedOn: string | null;
  document: { title: string; fileId: string } | null;
  lines: BudgetLine[];
  versions: BudgetVersion[];
  /** The budget row's stamp; a line edit restamps it. */
  dateUpdated: string | null;
  startedFrom?: string | null;
}
interface Answer {
  year: number;
  yearLabel: string;
  currentYear: number;
  years: number[];
  startMonth: number;
  today: string;
  canWrite: boolean;
  reportsOn: boolean;
  operatingFundId: string | null;
  funds: Array<{ id: string | null; name: string; closed: boolean }>;
  budgets: Budget[];
  prepaid: Array<{ fundId: string | null; category: string; note: string }>;
  previous: Array<string | null>;
}

const { buildOrgPath } = useOrgNavigation();
const { getAuthUrl } = useDirectusFiles();
const { selectedOrgId } = await useSelectedOrg();

/** Null until picked: the server answers the current fiscal year. Compare Years links here with `?year=`. */
const askedYear = Number(useRoute().query.year);
const pickedYear = ref<number | null>(Number.isInteger(askedYear) && askedYear >= 2000 && askedYear <= 2100 ? askedYear : null);
const pickedFund = ref<string | null>(null);

const { data, status, error, refresh } = await useAsyncData(
  () => `budgets-${selectedOrgId.value}-${pickedYear.value ?? "current"}`,
  () =>
    selectedOrgId.value
      ? $fetch<Answer>("/api/org/money/budgets", { query: { orgId: selectedOrgId.value, ...(pickedYear.value ? { year: pickedYear.value } : {}) } })
      : Promise.resolve(null),
  { server: false, watch: [selectedOrgId, pickedYear] }
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
// docs/plan-loan-tracking.md D9: principal is not spending, but the money still has to be found.
const { data: loanNote } = await useAsyncData(
  () => `budget-loans-${selectedOrgId.value}-${data.value?.year ?? "none"}`,
  () => {
    if (!selectedOrgId.value || !data.value) return Promise.resolve(null);
    const { start, end } = fiscalYearRange(data.value.year, data.value.startMonth);
    return $fetch<{ principal: number | null }>("/api/org/loans/notes", { query: { orgId: selectedOrgId.value, from: start, to: end } }).catch(() => null);
  },
  { server: false, watch: [selectedOrgId, data] }
);
watch(selectedOrgId, () => {
  pickedYear.value = null;
  pickedFund.value = null;
});

const fund = computed(() => data.value?.funds.find((f) => f.id === pickedFund.value) ?? data.value?.funds[0] ?? null);
const budget = computed(() => data.value?.budgets.find((b) => b.fundId === (fund.value?.id ?? null)) ?? null);
const canWrite = computed(() => !!data.value?.canWrite);
const adopted = computed(() => budget.value?.state === "adopted");
/** A year that is over: its budget is typed in from the paper, not planned. */
const isPast = computed(() => !!data.value && data.value.year < data.value.currentYear);
const lastYear = computed(() => (data.value ? data.value.year - 1 : 0));
const hasPrevious = computed(() => !!data.value?.previous.includes(fund.value?.id ?? null));

/** The fee estimate under Operating's bank fees line; absent when the read fails or payments are off. */
const { data: estimate } = await useAsyncData(
  () => `fee-estimate-${selectedOrgId.value}`,
  () =>
    selectedOrgId.value && canWrite.value
      ? $fetch<FeeEstimate & { payer: FeePayer }>("/api/org/money/fee-estimate", { query: { orgId: selectedOrgId.value } })
      : Promise.resolve(null),
  { server: false, watch: [selectedOrgId, canWrite] }
);
const feeNote = computed(() => {
  const e = estimate.value;
  if (!e || !canWrite.value || !budget.value || budget.value.fundId !== data.value?.operatingFundId) return null;
  const dollars = wholeDollarsUp(currentPayerCents(e, e));
  if (dollars <= 0) return null;
  // Offered only where last year's line was kept.
  return { sentence: feeEstimateSentence(dollars, e.basis), use: budget.value.startedFrom === "budget" ? dollars : null };
});

/** "Use $X" outside editing: the bank fees line becomes the estimate. */
function useEstimate(amount: number) {
  const b = budget.value;
  if (!b) return;
  const rest = b.lines.filter((l) => !(l.kind === "expense" && l.category === "bank_fees"));
  return save([...rest, { kind: "expense", category: "bank_fees", amount, months: null }]);
}

const prepaid = computed(() => (data.value?.prepaid ?? []).filter((p) => p.fundId === (fund.value?.id ?? null)));

/** The same budget by year or by month; editing is always the yearly table. */
const view = ref("year");
const VIEWS = [{ value: "year", label: "Yearly" }, { value: "month", label: "Monthly" }];

const editing = ref(false);
const saving = useSaving();
watch(budget, (b, was) => {
  if (b?.id !== was?.id) editing.value = false;
});

// Presence while the table is in edit mode, and the save-time check on the
// budget row (docs/spec-presence.md §3): "Review theirs" copies the typed
// figures and rereads.
const { others: editors } = useEditingPresence("budgets", () => budget.value?.id ?? null, editing, () => selectedOrgId.value);
let typed: BudgetLine[] = [];
const guard = useSaveGuard({
  // Reread first, then leave edit mode: the other way round, the table shows
  // the figures this page loaded with until the reread lands.
  reload: async () => {
    await refresh();
    editing.value = false;
  },
  mine: () => typed.map((l) => `${l.kind} ${l.category}: ${l.amount}`).join("\n"),
});
watch(() => budget.value?.dateUpdated, (d) => (guard.stamp.value = d ?? null), { immediate: true });

const start = (from: BudgetSource) =>
  saving.run(from, async () => {
    if (!data.value) return;
    try {
      const res = await $fetch<{ budget: Budget; nothingRecorded: boolean; notLabelled: number }>("/api/org/money/budgets", {
        method: "POST",
        body: { orgId: selectedOrgId.value, year: data.value.year, fund: fund.value?.id ?? null, from },
      });
      // The first budget of a community with no funds yet creates them.
      pickedFund.value = res.budget.fundId;
      await refresh();
      if (res.notLabelled) toast.info(`${money(res.notLabelled)} spent in ${lastYear.value} is not labelled in Past Years yet, so it is not in this budget.`);
      if (from === "blank" || res.nothingRecorded || !res.budget.lines.length) {
        editing.value = true;
        if (res.nothingRecorded) toast.info(`Nothing was recorded in ${lastYear.value}. Type the figures in.`);
      }
    } catch (e) {
      toast.error(failureReason(e, "The budget wasn't started. Try again."));
      await refresh();
    }
  });

/** The write and the reread; a refusal is thrown, so the caller shows it over what was typed. */
async function write(id: string, lines: BudgetLine[], change?: BudgetChange) {
  typed = lines;
  const res = await guard.save((expect) =>
    $fetch<{ changed: number; recorded: boolean | null; date_updated: string | null }>(`/api/org/money/budgets/${id}`, {
      method: "PATCH",
      body: { orgId: selectedOrgId.value, lines, ...(change ? { reason: change.reason, ...(change.changedOn ? { changed_on: change.changedOn } : { typo: true }) } : {}), ...(expect ? { expect } : {}) },
    })
  );
  // "Review theirs" reread it; nothing was saved.
  if (!res) return;
  await refresh();
  editing.value = false;
  if (res.recorded === false) toast.warning("Saved, but the Community Ledger didn't record the change.");
  else toast.success(res.changed ? "Budget saved" : "Nothing changed");
}

/** The figures waiting for "when did it change, and why?". */
const changing = shallowRef<{ id: string; lines: BudgetLine[] } | null>(null);
const changeOpen = ref(false);
const saveChange = (change: BudgetChange) => (changing.value ? write(changing.value.id, changing.value.lines, change) : Promise.resolve());

/** Each change since it was adopted: the day, why, and money out before and after, in cents. */
const changes = computed(() => {
  const b = budget.value;
  if (!b) return [];
  const out = (lines: BudgetLine[]) => lines.filter((l) => l.kind === "expense").reduce((s, l) => s + Math.round(l.amount * 100), 0);
  return b.versions.map((v, i) => ({ on: v.changed_on, reason: v.reason, from: out(v.lines), to: out(b.versions[i + 1]?.lines ?? b.lines) }));
});

async function save(lines: BudgetLine[]) {
  const b = budget.value;
  if (!b) return;
  if (adopted.value) {
    changing.value = { id: b.id, lines };
    changeOpen.value = true;
    return;
  }
  await saving.run(async () => {
    try {
      await write(b.id, lines);
    } catch (e) {
      toast.error(failureReason(e, "The budget wasn't saved. Try again."));
    }
  });
}

const adoptOpen = ref(false);
const primary = computed(() => {
  if (!canWrite.value || !budget.value || editing.value) return undefined;
  if (adopted.value) return { label: "Edit", icon: "lucide:pencil", testid: "budget-edit", onSelect: () => (editing.value = true) };
  if (!budget.value.lines.length) return undefined;
  return { label: "Adopt", icon: "lucide:check", testid: "budget-adopt", onSelect: () => (adoptOpen.value = true) };
});

const selectClass = "px-3 py-2 border rounded-md bg-background text-sm";
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer :ref="saving.root" class="space-y-4">
      <AppPageHeader
        :back-to="buildOrgPath('/admin/payments')"
        back-label="Money"
        title="Budget"
        description="An amount per category for each fiscal year. Owners see a budget once it is adopted."
        :more="[{ label: 'Compare Years', icon: 'lucide:chart-column', testid: 'budget-compare', onSelect: () => navigateTo(buildOrgPath('/finances/compare')) }]"
        :primary="primary"
      />

      <div v-if="pending && !data" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading the budget" />
      </div>
      <div v-else-if="error || !data" class="ios-card">
        <AppEmptyState icon="lucide:calculator" title="The budget isn't available" :description="failureReason(error, 'Check your connection and try again.')" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try again</AppButton></template>
        </AppEmptyState>
      </div>

      <template v-else>
        <div class="flex flex-wrap items-center gap-3">
          <label class="flex items-center gap-2 text-sm t-text-muted">
            Year
            <select :value="data.year" :disabled="editing" :class="selectClass" data-testid="budget-year" @change="pickedYear = Number(($event.target as HTMLSelectElement).value)">
              <option v-for="y in data.years" :key="y" :value="y">{{ y }}</option>
            </select>
          </label>
          <label v-if="data.funds.length > 1" class="flex items-center gap-2 text-sm t-text-muted">
            Fund
            <select :value="fund?.id ?? ''" :disabled="editing" :class="selectClass" data-testid="budget-fund" @change="pickedFund = ($event.target as HTMLSelectElement).value">
              <option v-for="f in data.funds" :key="f.id ?? ''" :value="f.id ?? ''">{{ f.name }}{{ f.closed ? " (closed)" : "" }}</option>
            </select>
          </label>
        </div>

        <div v-if="!budget" class="ios-card">
          <AppEmptyState
            icon="lucide:calculator"
            :title="`No ${data.yearLabel} budget for ${fund?.name ?? 'Operating'}`"
            :description="
              !canWrite || fund?.closed
                ? 'The admin or the Treasurer starts one.'
                : isPast
                  ? `Type in the budget the board had for ${data.yearLabel}: one amount per category.`
                  : lastYear >= data.currentYear
                  ? `Start from what was spent in ${lastYear} so far (through ${formatDay(data.today)}), from the ${lastYear} budget, or blank.`
                  : `Start from what was spent in ${lastYear}, from the ${lastYear} budget, or blank.`
            "
            size="sm"
          >
            <template v-if="canWrite && !fund?.closed" #actions>
              <AppButton v-if="isPast" :saving="saving.is('blank')" saving-label="Starting…" data-testid="start-blank" @click="start('blank')">Type It In</AppButton>
              <AppButton v-if="!isPast" :saving="saving.is('actuals')" saving-label="Starting…" data-testid="start-actuals" @click="start('actuals')">
                Start from {{ lastYear }} actuals
              </AppButton>
              <AppButton v-if="hasPrevious" variant="outline" :saving="saving.is('budget')" saving-label="Copying…" data-testid="start-budget" @click="start('budget')">Copy {{ lastYear }} budget</AppButton>
              <AppButton v-if="!isPast" variant="outline" :saving="saving.is('blank')" saving-label="Starting…" data-testid="start-blank" @click="start('blank')">Start blank</AppButton>
            </template>
          </AppEmptyState>
        </div>

        <div v-else class="ios-card p-4 sm:p-6 space-y-4">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="budget-state">
            <AppStatusDot :tone="adopted ? 'good' : 'warn'" :label="adopted ? budget.adoptedOn ? `Adopted ${formatDay(budget.adoptedOn)}` : 'Adopted' : 'Draft'" />
            <a v-if="budget.document" :href="getAuthUrl(budget.document.fileId)" target="_blank" rel="noopener" class="text-sm underline t-text" data-testid="budget-pdf">
              Budget PDF
            </a>
            <NuxtLink v-if="adopted" :to="buildOrgPath('/ledger')" class="text-sm underline t-text-muted">Changes in the Community Ledger</NuxtLink>
            <AppEditingPresence v-if="editing" :others="editors" class="ml-auto" />
            <AppButton v-if="canWrite && !adopted && !editing" variant="outline" size="sm" class="ml-auto" data-testid="budget-edit" @click="editing = true">
              <Icon name="lucide:pencil" class="w-4 h-4 mr-1.5" /> Edit
            </AppButton>
          </div>
          <ul v-if="changes.length" class="space-y-1" data-testid="budget-changes">
            <li v-for="c in changes" :key="c.on" class="text-sm t-text-muted">Changed {{ formatDay(c.on) }}<template v-if="c.from !== c.to">: money out went from {{ usd(c.from) }} to {{ usd(c.to) }}</template>. {{ c.reason }}</li>
          </ul>
          <AppSegmentedControl v-if="budget.lines.length && !editing" v-model="view" :items="VIEWS" size="sm" label="Show the budget" data-testid="budget-view" />
          <p v-if="loanNote?.principal" class="text-sm t-text-muted" data-testid="budget-loan-principal">Loan principal of {{ usd(loanNote.principal) }} this year is not in this budget.</p>
          <BudgetMonths v-if="view === 'month' && !editing && budget.lines.length" :lines="budget.lines" :start-month="data.startMonth" :prepaid="prepaid" />
          <BudgetTable v-else :lines="budget.lines" :start-month="data.startMonth" :editing="editing" :saving="saving.is()" :fee-note="feeNote" :prepaid="prepaid" @save="save" @use="useEstimate" @cancel="editing = false" />
        </div>

        <BudgetChangeSheet v-if="budget && adopted" v-model:open="changeOpen" :today="data.today" :current="data.year === data.currentYear" :after="budget.versions.at(-1)?.changed_on" :save="saveChange" />
        <BudgetAdoptSheet
          v-if="budget && !adopted"
          v-model:open="adoptOpen"
          :org-id="selectedOrgId!"
          :budget-id="budget.id"
          :date-updated="budget.dateUpdated"
          :today="data.today"
          :past="isPast"
          :reports-on="data.reportsOn"
          @adopted="refresh()"
        />
      </template>
    </PageContainer>
  </div>
</template>
