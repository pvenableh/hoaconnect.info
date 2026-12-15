<!--
  BarRows — one horizontal bar per row, largest first, each labelled directly
  with its amount (no legend to decode). A row may carry a budget mark, a
  second (last year's) bar, a link, or be tapped. Colours are the chart tokens,
  so light and dark follow the theme. Plan §2: charts 2 and 3.
-->
<script setup lang="ts">
import { money } from "./money";

export interface BarRow {
  key: string;
  label: string;
  value: number;
  /** The budget for the period: a mark on the track and "of $X". */
  mark?: number | null;
  /** Last year's amount, drawn as a muted second bar. */
  before?: number | null;
  /** The row opens this page instead of being tapped. */
  to?: string;
  /** A tap lists nothing for this row (a group of many vendors). */
  inert?: boolean;
}

const props = defineProps<{ rows: BarRow[]; selected?: string | null; beforeLabel?: string; label: string; pastValue?: boolean; pastBefore?: boolean }>();
const emit = defineEmits<{ select: [key: string] }>();
const NuxtLink = resolveComponent("NuxtLink");

const top = computed(() => Math.max(1, ...props.rows.flatMap((r) => [r.value, r.mark ?? 0, r.before ?? 0])));
const pct = (n: number) => `${Math.max(0, Math.min(100, (n / top.value) * 100))}%`;
const over = (r: BarRow) => r.mark != null && r.value > r.mark;
</script>

<template>
  <ul class="bar-rows space-y-3" :aria-label="label">
    <li v-for="r in rows" :key="r.key">
      <component
        :is="r.to ? NuxtLink : r.inert ? 'div' : 'button'"
        :to="r.to"
        :type="!r.to && !r.inert ? 'button' : undefined"
        class="bar-row"
        :class="{ 'bar-row--on': selected === r.key }"
        :aria-pressed="!r.to && !r.inert ? selected === r.key : undefined"
        :data-testid="`bar-row-${r.key}`"
        @click="!r.to && !r.inert && emit('select', r.key)"
      >
        <span class="flex items-baseline justify-between gap-3">
          <span class="type-body t-text truncate">{{ r.label }}</span>
          <span class="type-meta tabular-nums shrink-0">
            <span class="t-text">{{ money(r.value) }}</span>
            <template v-if="r.mark != null"> of {{ money(r.mark) }}</template>
            <template v-if="r.before != null"> · {{ beforeLabel }} {{ money(r.before) }}</template>
            <span v-if="over(r)" class="text-warning font-medium"> · over</span>
          </span>
        </span>
        <span class="bar-row__track" aria-hidden="true">
          <span class="bar-row__fill" :class="{ 'bar-row__fill--past': pastValue }" :style="{ width: pct(r.value) }" />
          <span v-if="r.mark != null" class="bar-row__mark" :style="{ left: pct(r.mark) }" />
        </span>
        <span v-if="r.before != null" class="bar-row__track bar-row__track--thin" aria-hidden="true">
          <span class="bar-row__fill bar-row__fill--before" :class="{ 'bar-row__fill--past': pastBefore }" :style="{ width: pct(r.before) }" />
        </span>
      </component>
    </li>
  </ul>
</template>

<style scoped>
.bar-row {
  display: block;
  width: 100%;
  text-align: left;
  padding: 0.25rem 0;
  border-radius: 0.5rem;
}
.bar-row--on .type-body {
  font-weight: 600;
}
.bar-row__track {
  position: relative;
  display: block;
  height: 0.75rem;
  margin-top: 0.25rem;
  border-radius: 0.25rem;
  background: var(--theme-bg-tertiary);
}
.bar-row__track--thin {
  height: 0.375rem;
  margin-top: 0.125rem;
}
.bar-row__fill {
  display: block;
  height: 100%;
  min-width: 2px;
  border-radius: 0.25rem;
  background: var(--chart-4);
}
.bar-row__fill--before {
  background: color-mix(in srgb, var(--chart-4) 40%, transparent);
}
/* A past year: muted and striped, so it reads without colour (print, colour blindness) as well as with it. */
.bar-row__fill--past {
  background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--chart-4) 45%, transparent) 0 4px, transparent 4px 7px);
  outline: 1px solid color-mix(in srgb, var(--chart-4) 60%, transparent);
  outline-offset: -1px;
  print-color-adjust: exact;
}
.bar-row__mark {
  position: absolute;
  top: -0.125rem;
  bottom: -0.125rem;
  width: 2px;
  background: var(--theme-text-primary);
}
</style>
