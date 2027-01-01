<!--
  BudgetMonths — a budget month by month: each line's twelve months and the
  year, in the fiscal year's order. An even line is the year divided by twelve.
  Read only; figures are typed in the yearly view. Scrolls sideways on a phone
  with the category kept in view.
-->
<script setup lang="ts">
import { lineMonths, type BudgetKind, type BudgetLine } from "#core/shared/finance/budget";
import { EXPENSE_CATEGORIES, INCOME_GROUPS } from "#core/shared/finance/categories";
import { money } from "~/components/Finances/money";

const props = defineProps<{ lines: BudgetLine[]; startMonth: number; prepaid?: Array<{ category: string; note: string }> }>();

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const months = computed(() => Array.from({ length: 12 }, (_, i) => SHORT[(props.startMonth - 1 + i) % 12]!));
const add = (list: number[]) => list.reduce((s, v) => s + Math.round(v * 100), 0) / 100;

const sections = computed(() =>
  ([["income", "Money in", "Total in", INCOME_GROUPS], ["expense", "Money out", "Total out", EXPENSE_CATEGORIES]] as const).map(([kind, title, total, all]) => {
    const rows = all.flatMap((c) => {
      const line = props.lines.find((l) => l.kind === (kind as BudgetKind) && l.category === c.key);
      return line ? [{ key: c.key, label: c.label, months: lineMonths(line), year: line.amount }] : [];
    });
    return { kind, title, total, rows, sums: months.value.map((_, i) => add(rows.map((r) => r.months[i]!))), year: add(rows.map((r) => r.year)) };
  })
);
const notes = computed(() => (props.prepaid ?? []).filter((p) => props.lines.some((l) => l.kind === "expense" && l.category === p.category)));
</script>

<template>
  <div class="space-y-6" data-testid="budget-months">
    <section v-for="s in sections" :key="s.kind" :aria-label="s.title">
      <h2 class="type-card t-text pb-1">{{ s.title }}</h2>
      <p v-if="!s.rows.length" class="text-sm t-text-muted">Nothing budgeted.</p>
      <div v-else class="overflow-x-auto" tabindex="0" role="region" :aria-label="`${s.title} by month`">
        <table class="w-full text-sm tabular-nums">
          <thead>
            <tr class="border-b">
              <th scope="col" class="sticky left-0 bg-card pr-3 py-1 text-left"><span class="sr-only">Category</span></th>
              <th v-for="m in months" :key="m" scope="col" class="type-micro t-text-muted px-2 py-1 text-right">{{ m }}</th>
              <th scope="col" class="type-micro t-text-muted pl-2 py-1 text-right">Year</th>
            </tr>
          </thead>
          <tbody class="divide-y">
            <tr v-for="r in s.rows" :key="r.key" :data-line="`${s.kind}:${r.key}`">
              <th scope="row" class="sticky left-0 bg-card pr-3 py-2 text-left font-normal t-text min-w-32">{{ r.label }}</th>
              <td v-for="(v, i) in r.months" :key="i" class="px-2 py-2 text-right" :class="v ? 't-text' : 't-text-muted'">{{ money(v) }}</td>
              <td class="pl-2 py-2 text-right t-text">{{ money(r.year) }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr class="border-t font-semibold t-text" :data-total="s.kind">
              <th scope="row" class="sticky left-0 bg-card pr-3 py-2 text-left">{{ s.total }}</th>
              <td v-for="(v, i) in s.sums" :key="i" class="px-2 py-2 text-right">{{ money(v) }}</td>
              <td class="pl-2 py-2 text-right">{{ money(s.year) }}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
    <ul v-if="notes.length" class="space-y-1" data-testid="budget-prepaid">
      <li v-for="n in notes" :key="n.note" class="type-meta t-text-muted">{{ n.note }}</li>
    </ul>
  </div>
</template>
