<!--
  PaymentHistoryMonths — a resident's payment history on a phone, one grouped
  inset list per month (docs/plan-ux-rollout.md W1.1). Each row is what was paid
  and when, the amount trailing; a payment opens its receipt, anything else its
  charge's page. The desk keeps
  the sortable table.
-->
<script setup lang="ts">
import { groupByMonth } from "#core/shared/month-groups";

export interface HistoryRow {
  id: string;
  description: string;
  date: string | null | undefined;
  amount: number;
  /** The server-drawn receipt, for a payment (spec-payments-owner §5.3). */
  receiptHref: string | null;
  chargeId: string | number | null;
}

const props = defineProps<{
  rows: HistoryRow[];
  /** Where a charge's page is. */
  chargePath: (id: string | number) => string;
  formatDate: (date: string | null | undefined) => string;
  currency: (value: number) => string;
}>();

const months = computed(() =>
  groupByMonth(props.rows, (r) => r.date, { currentYear: new Date().getFullYear(), undatedLabel: "Earlier" }),
);
// A payment opens its receipt; a charge marked paid with no payment on file, its page.
const linkOf = (r: HistoryRow) =>
  r.receiptHref
    ? { to: r.receiptHref, external: true, target: "_blank" }
    : { to: r.chargeId != null ? props.chargePath(r.chargeId) : undefined };
</script>

<template>
  <div class="space-y-4" data-testid="payments-history-months">
    <section v-for="m in months" :key="m.key" :aria-label="m.label" class="space-y-1.5">
      <h3 class="type-meta px-4" data-testid="payments-history-month">{{ m.label }}</h3>
      <AppGroupedList>
        <AppGroupedRow
          v-for="r in m.items"
          :key="r.id"
          :title="r.description"
          :meta="formatDate(r.date)"
          :trailing="currency(r.amount)"
          v-bind="linkOf(r)"
          data-testid="payments-history-row"
        />
      </AppGroupedList>
    </section>
  </div>
</template>
