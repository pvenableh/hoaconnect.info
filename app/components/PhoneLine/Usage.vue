<!--
  PhoneLineUsage — "This month" (docs/spec-phone-line.md §14.3, item 7): a bar
  and a percentage, never dollars (decision 16).
-->
<script setup lang="ts">
import type { PhoneState } from "#core/shared/phone/types";

const props = defineProps<{ state: PhoneState }>();
const percent = computed(() => Math.max(0, Math.min(100, Math.round(props.state.usage?.percent ?? 0))));
</script>

<template>
  <section class="space-y-2" aria-labelledby="phone-usage-title" data-testid="phone-usage">
    <h2 id="phone-usage-title" class="type-section t-text">This month</h2>
    <div
      class="h-2 w-full overflow-hidden rounded-full t-bg-subtle"
      role="progressbar"
      aria-label="Calls used this month"
      :aria-valuenow="percent"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <div class="h-full rounded-full" :class="percent >= 80 ? 'bg-warning' : 'bg-[var(--theme-accent-mark)]'" :style="{ width: `${percent}%` }" />
    </div>
    <p class="type-body t-text">About {{ percent }}% of this month's calls used</p>
    <p class="type-meta t-text-muted">About 600 minutes are included each month. The count starts over on the 1st.</p>
  </section>
</template>
