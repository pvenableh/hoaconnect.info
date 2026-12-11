<!--
  PaymentHistoryMonths — a resident's payment history on a phone, one grouped
  inset list per month (docs/plan-ux-rollout.md W1.1). Each row is what was paid
  and when, the amount trailing; it opens the charge's page (its receipt lives
  there), or Stripe's receipt when the payment names no charge. The desk keeps
  the sortable table.
-->
<script setup lang="ts">
import { groupByMonth } from "#core/shared/month-groups";

export interface HistoryRow {
  id: string;
  description: string;
  date: string | null | undefined;
  amount: number;
  receiptUrl: string | null;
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
const linkOf = (r: HistoryRow) => (r.chargeId != null ? props.chargePath(r.chargeId) : r.receiptUrl ?? undefined);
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
          :to="linkOf(r)"
          data-testid="payments-history-row"
        />
      </AppGroupedList>
    </section>
  </div>
</template>
