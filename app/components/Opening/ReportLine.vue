<!--
  OpeningReportLine — the Reports tab's opening line (package 4.11,
  docs/spec-payments-desk.md §21.4): the opening balance under review, and the
  fund openings adjusted since the books opened, each with its date. Read from
  /api/org/funds/report's `opening`.
-->
<script setup lang="ts">
import { centsUsd, longDay } from "./opening";

defineProps<{
  opening: {
    startDate: string;
    underReviewCents: number;
    adjustedSince: Array<{ id: string; fund: string | null; cents: number; postedAt: string | null }>;
  };
}>();
const { buildOrgPath } = useOrgNavigation();
</script>

<template>
  <section class="ios-card p-4 sm:p-5 space-y-2" data-testid="opening-report-line">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <p class="t-text">Opening balance under review <span class="t-text-muted">· books start {{ longDay(opening.startDate) }}</span></p>
      <NuxtLink :to="buildOrgPath('/admin/payments/opening')" class="tabular-nums font-medium t-text-accent hover:underline">{{ centsUsd(opening.underReviewCents) }}</NuxtLink>
    </div>
    <div v-if="opening.adjustedSince.length" class="text-sm t-text-muted space-y-0.5">
      <p>Openings adjusted since {{ longDay(opening.startDate) }}:</p>
      <p v-for="a in opening.adjustedSince" :key="a.id" class="tabular-nums">
        {{ a.fund ?? "A fund" }} {{ a.cents >= 0 ? "+" : "−" }}{{ centsUsd(Math.abs(a.cents)) }}<template v-if="a.postedAt">, {{ longDay(a.postedAt.slice(0, 10)) }}</template>
      </p>
    </div>
  </section>
</template>
