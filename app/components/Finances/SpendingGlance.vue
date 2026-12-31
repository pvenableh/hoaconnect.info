<!--
  Spending at a glance: the period's spending as a ring with each share, and a
  sentence that says the main thing. For owners as much as the board; the bars
  under "Where it went" keep the detail.
-->
<script setup lang="ts">
import { spendingPicture } from "#core/shared/finance/spending-picture";
import type { FinancesAnswer } from "#core/shared/reporting/finances";
import { money } from "./money";

const props = defineProps<{ data: FinancesAnswer }>();

const picture = computed(() => spendingPicture(props.data.byCategory, money));
const series = computed(() => (picture.value?.slices ?? []).map((s) => ({ key: s.key, label: `${s.label} · ${s.share}`, color: s.color })));
const values = computed(() => Object.fromEntries((picture.value?.slices ?? []).map((s) => [s.key, s.value])));
</script>

<template>
  <section v-if="picture" class="ios-card p-4 space-y-3" aria-labelledby="fin-glance" data-testid="finances-glance">
    <h2 id="fin-glance" class="type-card">Spending at a glance</h2>
    <p v-if="picture.sentences.length" class="type-body" data-testid="finances-glance-words">{{ picture.sentences.join(" ") }}</p>
    <ClientOnly>
      <AppChartDonut :series="series" :values="values" :format="money" center-label="spent" />
    </ClientOnly>
  </section>
</template>
