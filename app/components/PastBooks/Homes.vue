<!--
  Homes — the homes on Past Years › Summary (docs/spec-past-books.md §7.3): what each home
  paid for each month of the year, and ahead for after the start; with past
  rates, what it owed (on the first day and for the year) and the difference,
  with the months it is behind. Positive is behind; negative is paid over.
-->
<script setup lang="ts">
import { centsMoney } from "~/components/Bank/bank";
import { monthName, type GridHome } from "#core/shared/bank/past-summary";
import type { OpenFigure, ReportAnswer } from "./past-years";

const props = defineProps<{ report: ReportAnswer; phone: boolean }>();
const emit = defineEmits<{ open: [OpenFigure] }>();

const open = (v: OpenFigure) => emit("open", v);
const short = (ym: string) => monthName(ym).slice(0, 3);
const anyNoMonth = computed(() => props.report.grid.some((h) => h.noMonth.rows.length));
const anyAhead = computed(() => props.report.grid.some((h) => h.paidAhead.rows.length));
const owing = computed(() => props.report.hasRates);
const anyOpening = computed(() => props.report.grid.some((h) => h.openingOwedCents));
const behindText = (h: GridHome) => (h.behind.length ? `Behind for ${h.behind.map(short).join(", ")}` : "");
const differenceClass = (c: number | null) => (c && c > 0 ? "text-warning" : "");
</script>

<template>
  <div class="ios-card p-4 space-y-2" data-testid="homes-grid">
    <p v-if="!owing && report.grid.length" class="text-sm t-text-muted" data-testid="homes-no-rates">Add past rates under Setup to see what each home owed and who is behind.</p>
    <AppEmptyState v-if="!report.grid.length" title="No homes yet" description="Add your homes to see what each one paid." size="sm" />
    <ul v-else-if="phone" class="divide-y">
      <li v-for="h in report.grid" :key="h.unitId" class="flex items-center justify-between gap-3 py-2 min-h-11 text-sm" data-testid="home-row">
        <span class="t-text">
          {{ h.label }}
          <span v-if="owing" class="block type-meta t-text-muted tabular-nums">Owed {{ centsMoney(h.openingOwedCents + (h.owedCents ?? 0)) }}<template v-if="h.behind.length"> · {{ behindText(h) }}</template></span>
          <span v-if="h.paidAhead.rows.length" class="block type-meta t-text-muted">Paid ahead <PastBooksAmount :figure="h.paidAhead" :title="`${h.label}, paid ahead`" @open="open" /></span>
        </span>
        <span class="text-right tabular-nums">
          <PastBooksAmount :figure="h.total" :title="`${h.label}, paid for ${report.year}`" @open="open" />
          <span v-if="owing" class="block type-meta" :class="differenceClass(h.differenceCents)" data-testid="home-difference">{{ centsMoney(h.differenceCents ?? 0) }}</span>
        </span>
      </li>
    </ul>
    <div v-else class="overflow-x-auto">
      <table class="w-full text-sm tabular-nums">
        <thead>
          <tr class="type-micro t-text-muted text-right">
            <th class="py-1 text-left">Home</th>
            <th v-if="owing && anyOpening" class="py-1 pl-2">Owed at start</th>
            <th v-for="m in report.months" :key="m" class="py-1 pl-2">{{ short(m) }}</th>
            <th v-if="anyNoMonth" class="py-1 pl-2">No month</th>
            <th v-if="owing" class="py-1 pl-3">Owed</th>
            <th class="py-1 pl-3">Paid</th>
            <th v-if="owing" class="py-1 pl-3">Difference</th>
            <th v-if="anyAhead" class="py-1 pl-3">Paid ahead</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          <tr v-for="h in report.grid" :key="h.unitId" class="text-right" data-testid="home-row">
            <th class="py-1 text-left font-normal whitespace-nowrap">{{ h.label }}</th>
            <td v-if="owing && anyOpening" class="py-1 pl-2">{{ h.openingOwedCents ? centsMoney(h.openingOwedCents) : "—" }}</td>
            <td v-for="(m, i) in report.months" :key="m" class="py-1 pl-2" :class="h.behind.includes(m) ? 'text-warning' : ''">
              <PastBooksAmount :figure="h.months[i]!" :title="`${h.label}, ${monthName(m)}`" empty="—" @open="open" />
            </td>
            <td v-if="anyNoMonth" class="py-1 pl-2"><PastBooksAmount :figure="h.noMonth" :title="`${h.label}, no month named`" empty="—" @open="open" /></td>
            <td v-if="owing" class="py-1 pl-3" data-testid="home-owed">{{ centsMoney(h.owedCents ?? 0) }}</td>
            <td class="py-1 pl-3 font-medium"><PastBooksAmount :figure="h.total" :title="`${h.label}, paid for ${report.year}`" @open="open" /></td>
            <td v-if="owing" class="py-1 pl-3" :class="differenceClass(h.differenceCents)" :title="behindText(h)" data-testid="home-difference">{{ centsMoney(h.differenceCents ?? 0) }}</td>
            <td v-if="anyAhead" class="py-1 pl-3"><PastBooksAmount :figure="h.paidAhead" :title="`${h.label}, paid ahead`" empty="—" @open="open" /></td>
          </tr>
        </tbody>
      </table>
      <p v-if="owing" class="type-meta t-text-muted pt-2">Difference: owed at the start, plus owed for the year, less paid. Months in amber were paid less than owed.</p>
    </div>
  </div>
</template>
