<!-- "$8,700 over", "$7,900 under", "Can't say yet": what a year's spending was against its budget. Red is over. Whole dollars unless `exact`. -->
<script setup lang="ts">
import type { Verdict } from "#core/shared/reporting/compare-years";
import { money } from "./money";

const props = defineProps<{ verdict: Verdict; spent: number; budget: number | null; atLeast: boolean; /** Cents too: in a table. */ exact?: boolean }>();
const gap = computed(() => {
  const by = Math.abs(props.spent - (props.budget ?? 0));
  return money(props.exact || by < 1 ? Math.round(by * 100) / 100 : Math.round(by));
});
</script>

<template>
  <span v-if="verdict === 'over'" class="font-semibold text-destructive">{{ atLeast ? "At least " : "" }}{{ gap }} over</span>
  <span v-else-if="verdict === 'under'"><span class="font-semibold t-text">{{ gap }}</span> under</span>
  <span v-else>{{ verdict === "on" ? "On budget" : verdict === "none" ? "No budget" : "Can't say yet" }}</span>
</template>
