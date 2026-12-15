<!--
  Chart 3 · This year and last (plan §2): the same categories, two bars each,
  over the same span of both years.
-->
<script setup lang="ts">
import type { FinancesAnswer } from "#core/shared/reporting/finances";
import BarRows from "./BarRows.vue";

const props = defineProps<{ data: FinancesAnswer }>();
const pastThis = computed(() => props.data.pastYears.includes(props.data.year));
const pastLast = computed(() => props.data.pastYears.includes(props.data.year - 1));
const rows = computed(() =>
  props.data.thisYearAndLast
    .filter((r) => r.thisYear || r.lastYear)
    .map((r) => ({ key: r.category, label: r.label, value: r.thisYear, before: r.lastYear, inert: true })),
);
</script>

<template>
  <section class="ios-card p-4 space-y-3" aria-labelledby="fin-compare">
    <h2 id="fin-compare" class="type-card">This year and last</h2>
    <p v-if="!rows.length" class="type-meta">Nothing was paid in this period this year or last.</p>
    <BarRows v-else :rows="rows" before-label="last year" label="Spending this year and last year, by category" :past-value="pastThis" :past-before="pastLast" />
    <p v-if="pastThis || pastLast" class="type-meta" data-testid="finances-compare-tag">
      Striped bars: {{ [pastThis ? "this year" : "", pastLast ? "last year" : ""].filter(Boolean).join(" and ") }}, From bank statements. Not added to the other year.
    </p>
  </section>
</template>
