<!--
  CompareColumns — one column per year: what was spent, a line at the budget, a
  dashed line at the first budget where it changed, and red above the budget.
  Striped where something is missing. The caller sets the scale. Each column
  says its figures to a screen reader and on hover.
-->
<script setup lang="ts">
import { money, shortMoney } from "./money";

export interface CompareColumn {
  key: string | number;
  /** The year, said with the figures. */
  label: string;
  spent: number;
  budget?: number | null;
  firstBudget?: number | null;
  atLeast?: boolean;
}

const props = defineProps<{ columns: CompareColumn[]; /** Pixels. */ height: number; /** The chart at the top: wider columns. */ big?: boolean }>();
const top = computed(() => Math.max(1, ...props.columns.flatMap((c) => [c.spent, c.budget ?? 0, c.firstBudget ?? 0])) * 1.04);
const px = (n: number) => `${Math.max(0, (n / top.value) * props.height)}px`;
const over = (c: CompareColumn) => c.budget != null && c.spent > c.budget;
const words = (c: CompareColumn) =>
  `${c.label}: ${c.atLeast ? "at least " : ""}${money(c.spent)} spent${c.budget == null ? "" : `, budget ${money(c.budget)}`}${c.firstBudget == null ? "" : `, first budget ${money(c.firstBudget)}`}`;
</script>

<template>
  <span class="cmp-years" :class="{ 'cmp-years--big': big }">
    <span v-for="c in columns" :key="c.key" class="cmp-year">
      <span v-if="big" class="cmp-amount" aria-hidden="true">
        <span class="cmp-long">{{ c.atLeast ? "At least " : "" }}{{ money(Math.round(c.spent)) }}</span><span class="cmp-short">{{ shortMoney(c.spent) }}{{ c.atLeast ? "+" : "" }}</span>
      </span>
      <span class="cmp-plot" role="img" :aria-label="words(c)" :title="words(c)" :style="{ height: `${height}px` }">
        <span class="cmp-col" :class="{ 'cmp-col--part': c.atLeast, 'cmp-col--flat': over(c) }" :style="{ height: px(over(c) ? c.budget! : c.spent) }" />
        <span v-if="over(c)" class="cmp-col cmp-col--over" :style="{ bottom: px(c.budget!), height: `max(3px, ${px(c.spent - c.budget!)})` }" />
        <span v-if="c.budget != null" class="cmp-line" :style="{ bottom: px(c.budget) }" />
        <span v-if="c.firstBudget != null" class="cmp-line cmp-line--first" :style="{ bottom: px(c.firstBudget) }" />
      </span>
      <slot :column="c">
        <span class="cmp-amount" aria-hidden="true"><span class="cmp-long">{{ money(Math.round(c.spent)) }}</span><span class="cmp-short">{{ shortMoney(c.spent) }}</span></span>
      </slot>
    </span>
  </span>
</template>

<style>
.cmp-years {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 0.25rem;
}
.cmp-year {
  display: block;
  min-width: 0;
  text-align: center;
}
.cmp-plot {
  position: relative;
  display: block;
  border-bottom: 1px solid var(--theme-border);
}
.cmp-col,
.cmp-swatch {
  background: var(--theme-accent-mark);
  border-radius: 0.25rem 0.25rem 0 0;
  print-color-adjust: exact;
}
.cmp-col {
  position: absolute;
  bottom: 0;
  left: 50%;
  width: 0.875rem;
  transform: translateX(-50%);
}
.cmp-years--big .cmp-col {
  width: 1.5rem;
}
.cmp-col--flat {
  border-radius: 0;
}
.cmp-col--over,
.cmp-swatch--over {
  background: var(--destructive);
}
.cmp-col--part,
.cmp-swatch--part {
  background: repeating-linear-gradient(135deg, var(--theme-accent-mark) 0 3px, color-mix(in srgb, var(--theme-accent-mark) 28%, transparent) 3px 6px);
}
.cmp-line {
  position: absolute;
  left: 50%;
  width: 1.75rem;
  border-top: 2px solid var(--theme-text-primary);
  transform: translate(-50%, 1px);
}
.cmp-years--big .cmp-line {
  width: min(3.5rem, 90%);
}
.cmp-line--first {
  border-top-style: dashed;
  border-top-color: var(--theme-text-muted);
}
.cmp-amount {
  display: block;
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
}
.cmp-years--big .cmp-amount {
  font-size: 0.9375rem;
  font-weight: 600;
}
.cmp-short {
  display: none;
}
@media (max-width: 767px) {
  .cmp-short {
    display: inline;
  }
  .cmp-long {
    display: none;
  }
  .cmp-years--big .cmp-amount {
    font-size: 0.8125rem;
  }
}
</style>
