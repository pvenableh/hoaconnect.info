<!--
  OpeningHubRow — the Money hub's line while an opening balance is under
  review (package 4.11, docs/spec-payments-desk.md §21.4): a warning row with
  the amount and since when, opening the record. Hidden at zero.
-->
<script setup lang="ts">
import { centsUsd, longDay } from "./opening";

defineProps<{ underReviewCents: number; startDate: string }>();
const { buildOrgPath } = useOrgNavigation();
</script>

<template>
  <NuxtLink
    :to="buildOrgPath('/admin/payments/opening')"
    class="ios-card px-4 py-3 flex items-center justify-between gap-3 hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
    data-testid="opening-hub-row"
  >
    <span class="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <AppStatusDot tone="warn" label="Opening balance under review" />
      <span class="type-meta t-text tabular-nums">{{ centsUsd(underReviewCents) }} · since {{ longDay(startDate) }}</span>
    </span>
    <Icon name="lucide:chevron-right" class="w-4 h-4 t-text-muted shrink-0" />
  </NuxtLink>
</template>
