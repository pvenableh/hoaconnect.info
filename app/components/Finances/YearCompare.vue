<!--
  Chart 3 · This year and last (plan §2): the same categories, two bars each,
  over the same span of both years.
-->
<script setup lang="ts">
import { comparedLine, stripedLine } from "#core/shared/finance/source-words";
import type { FinancesAnswer } from "#core/shared/reporting/finances";
import BarRows from "./BarRows.vue";

const props = defineProps<{ data: FinancesAnswer }>();
const compared = computed(() => comparedLine(props.data));
const striped = computed(() => stripedLine(props.data));
const rows = computed(() =>
  props.data.thisYearAndLast
    .filter((r) => r.thisYear || r.lastYear)
    .map((r) => ({ key: r.category, label: r.label, value: r.thisYear, before: r.lastYear, inert: true })),
);
</script>

<template>
  <section class="ios-card p-4 space-y-3" aria-labelledby="fin-compare">
    <h2 id="fin-compare" class="type-card">This year and last</h2>
    <p v-if="!data.comparedMonths.length" class="type-meta">Last year has no records for these months.</p>
    <p v-else-if="!rows.length" class="type-meta">Nothing was paid in this period this year or last.</p>
    <BarRows v-else :rows="rows" before-label="last year" label="Spending this year and last year, by category" :past-value="data.comparedFromTotals.thisYear" :past-before="data.comparedFromTotals.lastYear" />
    <p v-if="compared" class="type-meta" data-testid="finances-compared">{{ compared }}</p>
    <p v-if="striped" class="type-meta" data-testid="finances-compare-tag">{{ striped }}</p>
  </section>
</template>
