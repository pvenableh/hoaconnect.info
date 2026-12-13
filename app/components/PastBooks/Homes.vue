<!--
  Homes — Past Years › Homes (docs/spec-past-books.md §7.3): what each home
  paid for each month of the year, and ahead for after the start. What was owed
  comes with the past rates (PB.6a).
-->
<script setup lang="ts">
import { monthName } from "#core/shared/bank/past-summary";
import type { OpenFigure, ReportAnswer } from "./past-years";

const props = defineProps<{ report: ReportAnswer; phone: boolean }>();
const emit = defineEmits<{ open: [OpenFigure] }>();

const open = (v: OpenFigure) => emit("open", v);
const short = (ym: string) => monthName(ym).slice(0, 3);
const anyNoMonth = computed(() => props.report.grid.some((h) => h.noMonth.rows.length));
const anyAhead = computed(() => props.report.grid.some((h) => h.paidAhead.rows.length));
</script>

<template>
  <div class="ios-card p-4 space-y-2" data-testid="homes-grid">
    <AppEmptyState v-if="!report.grid.length" title="No homes yet" description="Add your homes to see what each one paid." size="sm" />
    <ul v-else-if="phone" class="divide-y">
      <li v-for="h in report.grid" :key="h.unitId" class="flex items-center justify-between gap-3 py-2 min-h-11 text-sm" data-testid="home-row">
        <span class="t-text">{{ h.label }}<span v-if="h.paidAhead.rows.length" class="block type-meta t-text-muted">Paid ahead <PastBooksAmount :figure="h.paidAhead" :title="`${h.label}, paid ahead`" @open="open" /></span></span>
        <PastBooksAmount :figure="h.total" :title="`${h.label}, paid for ${report.year}`" @open="open" />
      </li>
    </ul>
    <div v-else class="overflow-x-auto">
      <table class="w-full text-sm tabular-nums">
        <thead>
          <tr class="type-micro t-text-muted text-right">
            <th class="py-1 text-left">Home</th>
            <th v-for="m in report.months" :key="m" class="py-1 pl-2">{{ short(m) }}</th>
            <th v-if="anyNoMonth" class="py-1 pl-2">No month</th>
            <th class="py-1 pl-3">Paid</th>
            <th v-if="anyAhead" class="py-1 pl-3">Paid ahead</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          <tr v-for="h in report.grid" :key="h.unitId" class="text-right" data-testid="home-row">
            <th class="py-1 text-left font-normal whitespace-nowrap">{{ h.label }}</th>
            <td v-for="(m, i) in report.months" :key="m" class="py-1 pl-2">
              <PastBooksAmount :figure="h.months[i]!" :title="`${h.label}, ${monthName(m)}`" empty="—" @open="open" />
            </td>
            <td v-if="anyNoMonth" class="py-1 pl-2"><PastBooksAmount :figure="h.noMonth" :title="`${h.label}, no month named`" empty="—" @open="open" /></td>
            <td class="py-1 pl-3 font-medium"><PastBooksAmount :figure="h.total" :title="`${h.label}, paid for ${report.year}`" @open="open" /></td>
            <td v-if="anyAhead" class="py-1 pl-3"><PastBooksAmount :figure="h.paidAhead" :title="`${h.label}, paid ahead`" empty="—" @open="open" /></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
