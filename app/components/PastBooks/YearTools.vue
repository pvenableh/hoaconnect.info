<!--
  YearTools — the top of Past Years › Summary (docs/plan-past-years-simpler.md,
  change 5): the year's downloads, its charts, Close Year, where its rows came
  from and how far each account is labelled.
-->
<script setup lang="ts">
import { accountLabel, fdate } from "~/components/Bank/bank";
import { rowsCsvUrl } from "./past-books";
import { inAndOut, openCents, stateOf, type YearAnswer } from "./past-years";

const props = defineProps<{
  data: YearAnswer;
  orgId: string;
  startDate: string | null;
  helper: boolean;
  /** The summary is read, so its PDF and CSV can be too. */
  downloads: boolean;
  sharedSpan: string | null;
  reread: () => Promise<unknown>;
}>();

const reference = computed(() => props.data.source === "reference_ledger");
const fileUrl = (kind: "pdf" | "csv") => `/api/org/past-books/years/${props.data.year}/summary.${kind}?orgId=${encodeURIComponent(props.orgId)}`;
const progress = computed(() =>
  props.data.accounts
    .map((a) => {
      const mine = props.data.rows.filter((r) => r.account === a.id);
      const sum = (list: typeof mine) => list.reduce((s, r) => s + openCents(r), 0) / 100;
      const left = inAndOut(sum(mine.filter((r) => r.amount > 0)), sum(mine.filter((r) => r.amount < 0)));
      return { id: a.id, label: accountLabel(a), rows: mine.length, labelled: mine.filter((r) => stateOf(r) === "labelled").length, left };
    })
    .filter((a) => a.rows),
);
</script>

<template>
  <div class="space-y-3" data-testid="year-tools">
    <div class="flex flex-wrap items-center gap-2">
      <template v-if="downloads">
        <AppButton as-child variant="outline" size="sm"><a :href="fileUrl('pdf')" target="_blank" rel="noopener" data-testid="summary-pdf">Download PDF</a></AppButton>
        <AppButton as-child variant="ghost" size="sm"><a :href="fileUrl('csv')" download data-testid="summary-csv">Download Summary CSV</a></AppButton>
      </template>
      <!-- Finances reads statement years only; a reference ledger has no charts. -->
      <PastBooksChartsLink v-if="!reference && !helper" :key="`charts-${data.year}`" :year="data.year" />
      <PastBooksYearClose
        v-if="data.state && data.state !== 'closed' && !reference && !helper"
        :org-id="orgId"
        :year="data.year"
        :closed="false"
        :can-close="data.canUpload"
        :is-admin="!!data.canReopen"
        :reread="reread"
        :shared-span="sharedSpan"
      />
    </div>

    <div class="space-y-1 text-sm t-text-muted">
      <p v-if="reference" data-testid="year-reference">From the association's earlier records. Owners see them once shared; nothing else reads them.</p>
      <p v-else data-testid="year-source">From bank statements. Not reviewed.</p>
      <p v-if="startDate">Start of your books: {{ fdate(startDate) }}</p>
      <ul class="space-y-0.5 tabular-nums" data-testid="progress">
        <li v-for="a in progress" :key="a.id">
          {{ a.label }}: {{ a.labelled.toLocaleString("en-US") }} of {{ a.rows.toLocaleString("en-US") }} rows labelled<template v-if="a.left"> · {{ a.left }} not yet</template>
          <a v-if="!reference" :href="rowsCsvUrl(orgId, a.id, { year: data.year })" download class="ml-2 inline-block py-1 t-text-accent hover:underline" :aria-label="`Rows for QuickBooks, ${a.label}, ${data.year}`" data-testid="progress-csv">Rows for QuickBooks</a>
        </li>
      </ul>
    </div>
  </div>
</template>
