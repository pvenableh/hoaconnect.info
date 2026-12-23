<script setup lang="ts">
/**
 * Statements (docs/spec-month-close.md §6; package Y.1): the year's statements
 * from the fund ledger, the tier's set first. GET /api/org/money/ledger-statements
 * decides who sees them (the board's Finances answer) and answers 404 unless
 * FUND_LEDGER=1 and the community keeps a ledger; this page then shows 404 too.
 * Tables, not charts; one PDF of all of them.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import { fiscalYearLabel } from "#core/shared/reporting/finances";
import { formatDay } from "#core/shared/ledger/entries";
import { NOT_LEGAL_ADVICE, type Statement } from "#core/shared/ledger/statements/common";
import type { ReportReminders } from "#core/shared/ledger/rules/reminders";
import { cellText, centsText, statementsDoc } from "#core/shared/ledger/statements/view";

definePageMeta({ middleware: ["nav-gate", "subscription"], layout: "auth" });

interface RuleShown {
  id: string | null;
  citation: string | null;
  effective_from: string;
  confirmed: string | null;
  note: string | null;
}
interface Answer {
  year: number;
  years: number[];
  range: { start: string; end: string };
  startMonth: number;
  orgName: string | null;
  closed: boolean;
  tier: { code: string; name: string; basis: string } | null;
  tierRule: RuleShown | null;
  revenueRule: RuleShown | null;
  revenueCents: number | null;
  cover: string | null;
  noReservesText: string | null;
  noReservesRule: RuleShown | null;
  tierCount: number;
  reminders: ReportReminders;
  statements: Statement[];
}

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const year = ref<number | null>(null);

const { data, status, error, refresh } = await useAsyncData(
  () => `ledger-statements-${selectedOrgId.value}-${year.value}`,
  () => (selectedOrgId.value ? $fetch<Answer>("/api/org/money/ledger-statements", { query: { orgId: selectedOrgId.value, ...(year.value ? { year: year.value } : {}) } }) : Promise.resolve(null)),
  { server: false, watch: [selectedOrgId, year] },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
// Off (FUND_LEDGER, the community's setup) or not the board's: no such page.
watch(error, (e) => {
  const code = (e as { statusCode?: number } | null)?.statusCode;
  if (code === 404) showError({ statusCode: 404, statusMessage: "Page not found" });
});

const tierLine = computed(() => {
  const d = data.value;
  if (!d?.tier) return null;
  return `${d.tier.name}${d.tierRule?.citation ? ` (${d.tierRule.citation})` : ""}`;
});
const own = computed(() => data.value?.statements.slice(0, data.value.tierCount) ?? []);
const others = computed(() => data.value?.statements.slice(data.value.tierCount) ?? []);

const { busy: pdfBusy, downloadReportPdf } = useReportPdf();
const { read: readBrand } = useDocumentBrand(selectedOrgId);
async function downloadPdf() {
  const d = data.value;
  if (!d) return;
  try {
    await downloadReportPdf(
      statementsDoc({ orgName: d.orgName, yearLabel: fiscalYearLabel(d.year, d.startMonth), tierLine: tierLine.value ? `Report for this year: ${tierLine.value}.` : null, cover: d.cover, noReservesText: d.noReservesText, statements: d.statements }),
      readBrand(),
    );
  } catch (e) {
    toast.error(failureReason(e, "Couldn't make the PDF. Try again."));
  }
}
// The journal file (spec §11): a month at a time, or the year; QuickBooks Online's shape, or every field.
const journalMonth = ref("");
const monthsOfYear = computed(() => {
  const r = data.value?.range;
  if (!r) return [] as { value: string; label: string }[];
  const out: { value: string; label: string }[] = [];
  let [y, m] = [Number(r.start.slice(0, 4)), Number(r.start.slice(5, 7))];
  while (`${y}-${String(m).padStart(2, "0")}` <= r.end.slice(0, 7)) {
    const value = `${y}-${String(m).padStart(2, "0")}`;
    out.push({ value, label: new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) });
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
  }
  return out;
});
const packHref = computed(() => (data.value && selectedOrgId.value ? `/api/org/ledger/pack?orgId=${encodeURIComponent(selectedOrgId.value)}&year=${data.value.year}` : "#"));
const journalHref = (full: boolean) => {
  const d = data.value;
  if (!d || !selectedOrgId.value) return "#";
  const which = journalMonth.value ? `period=${journalMonth.value}` : `year=${d.year}`;
  return `/api/org/ledger/journal?orgId=${encodeURIComponent(selectedOrgId.value)}&${which}${full ? "&full=1" : ""}`;
};
const selectClass = "px-3 py-2 border rounded-md bg-background text-sm";
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-4">
      <AppPageHeader title="Statements" description="The year's statements, from your books." :back-to="buildOrgPath('/finances')" back-label="Finances" />

      <div v-if="pending && !data" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading statements" />
      </div>
      <div v-else-if="(error && !pending) || !data" class="ios-card">
        <AppEmptyState icon="lucide:file-spreadsheet" title="Statements aren't available" :description="failureReason(error, 'Check your connection and try again.')" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try again</AppButton></template>
        </AppEmptyState>
      </div>

      <template v-else>
        <div class="flex flex-wrap items-center gap-3">
          <label class="flex items-center gap-2 text-sm t-text-muted">
            Year
            <select :value="data.year" :class="selectClass" data-testid="statements-year" @change="year = Number(($event.target as HTMLSelectElement).value)">
              <option v-for="y in data.years" :key="y" :value="y">{{ fiscalYearLabel(y, data.startMonth) }}</option>
            </select>
          </label>
          <AppButton variant="outline" :disabled="pdfBusy" data-testid="statements-pdf" @click="downloadPdf">Download PDF</AppButton>
        </div>

        <section class="ios-card p-4 space-y-2" aria-label="Journal file" data-testid="statements-journal">
          <p class="type-micro">For your accountant</p>
          <p class="type-meta">Every entry as a spreadsheet file, to load into QuickBooks or any other books. Nothing is sent anywhere.</p>
          <div class="flex flex-wrap items-center gap-2">
            <select v-model="journalMonth" :class="selectClass" aria-label="Which part of the year" data-testid="journal-month">
              <option value="">The whole year</option>
              <option v-for="m in monthsOfYear" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
            <a :href="journalHref(false)" download class="underline text-sm" data-testid="journal-qbo">For QuickBooks Online</a>
            <a :href="journalHref(true)" download class="underline text-sm" data-testid="journal-full">Every detail</a>
          </div>
          <p class="type-meta">The whole year in one download, with a cover page that says how each file was made and which checks passed:</p>
          <a :href="packHref" download class="underline text-sm" data-testid="year-end-pack">Year-end pack{{ data.closed ? "" : " (draft: the year isn't closed)" }}</a>
        </section>

        <section class="ios-card p-4 space-y-1" aria-label="Which report" data-testid="statements-tier">
          <template v-if="data.tier">
            <p class="type-micro">Report the law asks for this year</p>
            <p class="type-card">{{ data.tier.name }}</p>
            <p v-if="data.revenueCents != null" class="type-body">Total revenue for the year: <span class="tabular-nums">{{ centsText(data.revenueCents) }}</span></p>
            <p class="type-meta">
              <span v-if="data.tierRule?.citation">{{ data.tierRule.citation }}, in effect from {{ formatDay(data.tierRule.effective_from) }}. </span>{{ NOT_LEGAL_ADVICE }}
            </p>
            <p class="type-meta">The board may always choose a higher level. Both sets are below: this year's first.</p>
          </template>
          <template v-else>
            <p class="type-body" data-testid="statements-no-rules">{{ data.cover }}</p>
            <p class="type-meta">Both sets of statements are below.</p>
          </template>
        </section>

        <section v-if="data.reminders.covered" class="ios-card p-4 space-y-2" aria-label="Dates and reminders" data-testid="statements-reminders">
          <p class="type-micro">Dates to keep in mind</p>
          <p v-if="data.reminders.nextTier" class="type-body" data-testid="reminder-next-tier">
            Revenue is <span class="tabular-nums">{{ centsText(data.reminders.nextTier.gap_cents) }}</span> below the level for “{{ data.reminders.nextTier.name }}”<template v-if="data.reminders.nextTier.per_unit_month_cents != null"> (about <span class="tabular-nums">{{ centsText(data.reminders.nextTier.per_unit_month_cents) }}</span> per unit per month)</template>.
          </p>
          <p v-if="data.reminders.deadlines?.prepare_by" class="type-body" data-testid="reminder-prepare">Report ready by {{ formatDay(data.reminders.deadlines.prepare_by) }}.</p>
          <p v-if="data.reminders.deadlines?.give_owners_by" class="type-body" data-testid="reminder-deliver">
            Give it to owners no later than {{ formatDay(data.reminders.deadlines.give_owners_by) }}<template v-if="data.reminders.deadlines.after_complete_days != null">, and within {{ data.reminders.deadlines.after_complete_days }} days of finishing it</template>.
          </p>
          <p v-if="data.reminders.website?.applies" class="type-body" data-testid="reminder-website">
            At {{ data.reminders.website.threshold }} {{ data.reminders.website.unit }} or more, the association needs a website for posting<template v-if="data.reminders.website.days != null"> (documents within {{ data.reminders.website.days }} days)</template>.
          </p>
          <p v-if="data.reminders.tax" class="type-body" data-testid="reminder-tax">Tax return ({{ data.reminders.tax.forms.join(" or ") }}): {{ data.reminders.tax.due }}{{ data.reminders.tax.due_on ? ` (${formatDay(data.reminders.tax.due_on)})` : "" }}.</p>
          <p class="type-meta">
            <span v-if="data.reminders.deadlines?.source.citation">{{ data.reminders.deadlines.source.citation }}. </span>{{ NOT_LEGAL_ADVICE }}
          </p>
        </section>

        <section v-if="data.noReservesText" class="ios-card p-4 space-y-1" aria-label="Reserves" data-testid="statements-no-reserves">
          <p class="type-body font-bold uppercase">{{ data.noReservesText }}</p>
          <p class="type-meta"><span v-if="data.noReservesRule?.citation">{{ data.noReservesRule.citation }}. </span>{{ NOT_LEGAL_ADVICE }}</p>
        </section>

        <template v-for="(group, gi) in [own, others]" :key="gi">
          <h2 v-if="group.length && data.tier" class="type-section pt-2">{{ gi === 0 ? "This year's statements" : "Also prepared" }}</h2>
          <section v-for="s in group" :key="s.id" class="ios-card p-4 space-y-2" :aria-labelledby="`st-${s.id}`" :data-testid="`statement-${s.id}`">
            <div>
              <h3 :id="`st-${s.id}`" class="type-card">{{ s.title }}</h3>
              <p class="type-meta">{{ s.mark }}</p>
            </div>
            <p v-if="!s.rows.length" class="type-body t-text-muted">Nothing for this year.</p>
            <div v-else class="overflow-x-auto -mx-4 px-4">
              <table class="w-full text-sm tabular-nums">
                <thead>
                  <tr class="border-b border-[var(--theme-divider)]">
                    <th scope="col" class="text-left font-medium t-text-muted py-2 pr-4"><span class="sr-only">Line</span></th>
                    <th v-for="c in s.columns" :key="c.id" scope="col" class="font-medium t-text-muted py-2 px-2 whitespace-nowrap" :class="c.text ? 'text-left' : 'text-right'">{{ c.label }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in s.rows" :key="r.key" class="border-b border-[var(--theme-divider)] last:border-0" :class="r.strong ? 'font-semibold' : ''">
                    <th scope="row" class="text-left font-[inherit] py-2 pr-4 min-w-[12rem]">{{ r.label }}</th>
                    <td v-for="c in s.columns" :key="c.id" class="py-2 px-2" :class="c.text ? 'text-left' : 'text-right whitespace-nowrap'">{{ cellText(r.cells[c.id], c.text) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-for="(n, i) in s.notes.filter((x) => x !== data!.noReservesText)" :key="i" class="type-meta">{{ n }}</p>
          </section>
        </template>
      </template>
    </PageContainer>
  </div>
</template>
