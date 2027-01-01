<!--
  CoversMonths — "Covers more than one month?" on a payment: the first and last
  month, and what that comes to a month. Closed until asked for. The last month
  is always after the first, so there is nothing to refuse. The payment itself
  stays whole on the day it was paid (core/shared/finance/covered-months.ts).
-->
<script setup lang="ts">
import { MAX_COVERED_MONTHS, monthAfter, monthsFromTo, perMonthWords } from "#core/shared/finance/covered-months";

const props = defineProps<{
  /** "YYYY-MM", or empty for a payment that covers no particular months. */
  from: string;
  to: string;
  cents: number;
  /** The month it was paid: where the choices begin. */
  paid: string;
}>();
const emit = defineEmits<{ change: [from: string, to: string] }>();
const id = useId();

const label = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const months = computed(() => monthsFromTo(props.from, props.to));
const firsts = computed(() => {
  const near = Array.from({ length: 49 }, (_, i) => monthAfter(props.paid, i - 24));
  return !props.from || near.includes(props.from) ? near : [...near, props.from].sort();
});
const lasts = computed(() => (props.from ? Array.from({ length: MAX_COVERED_MONTHS - 1 }, (_, i) => monthAfter(props.from, i + 1)) : []));

const open = () => emit("change", props.paid, monthAfter(props.paid, 11));
/** Moving the first month keeps the length. */
const moveFrom = (from: string) => emit("change", from, monthAfter(from, Math.max(months.value.length, 2) - 1));
const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
</script>

<template>
  <div data-testid="covers-months">
    <AppButton v-if="!from" type="button" variant="link" size="sm" class="h-auto p-0" data-testid="covers-open" @click="open">Covers more than one month?</AppButton>
    <div v-else class="space-y-2">
      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1">
          <Label :for="`${id}-from`">Covers from</Label>
          <select :id="`${id}-from`" :value="from" :class="selectClass" data-testid="covers-from" @change="moveFrom(($event.target as HTMLSelectElement).value)">
            <option v-for="m in firsts" :key="m" :value="m">{{ label(m) }}</option>
          </select>
        </div>
        <div class="space-y-1">
          <Label :for="`${id}-to`">To</Label>
          <select :id="`${id}-to`" :value="to" :class="selectClass" data-testid="covers-to" @change="emit('change', from, ($event.target as HTMLSelectElement).value)">
            <option v-for="m in lasts" :key="m" :value="m">{{ label(m) }}</option>
          </select>
        </div>
      </div>
      <p class="type-meta t-text-muted" aria-live="polite" data-testid="covers-math">
        <template v-if="cents > 0 && months.length">{{ perMonthWords(cents, months.length) }}. The payment still counts in full on the day it was paid.</template>
        <template v-else>{{ months.length }} months.</template>
        <AppButton type="button" variant="link" size="sm" class="h-auto p-0 align-baseline ml-1" @click="emit('change', '', '')">Remove</AppButton>
      </p>
    </div>
  </div>
</template>
