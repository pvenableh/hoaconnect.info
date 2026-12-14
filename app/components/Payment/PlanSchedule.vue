<!--
  PaymentPlanSchedule — a payment plan's payments, one row each
  (docs/spec-payment-plans.md §8): the ask sheet, the plan card, the approval
  and the desk's household sheet. With `states` (a running plan) each row says
  whether it is paid, on its way, late or due later.
-->
<script setup lang="ts">
import { INSTALLMENT_WORDS, planMoney, shortDay } from "#core/shared/billing/payment-plan-view";
import type { InstallmentState, PlanInstallment } from "#core/shared/billing/payment-plan";

const props = defineProps<{
  installments: readonly PlanInstallment[];
  states?: readonly InstallmentState[] | null;
}>();

const rows = computed(() => {
  const by = new Map((props.states ?? []).map((s) => [s.n, s]));
  const of = props.installments.length;
  return props.installments.map((i) => {
    const s = by.get(i.n) ?? null;
    const words = s ? INSTALLMENT_WORDS[s.state] : null;
    const part = s && s.leftCents > 0 && s.leftCents < s.cents ? `${planMoney(s.leftCents)} left` : "";
    return {
      n: i.n,
      title: `Payment ${i.n} of ${of}`,
      meta: [`Due ${shortDay(s?.due ?? i.due)}`, words?.label ?? "", part].filter(Boolean).join(" · "),
      tone: words ? (words.tone === "good" ? "ok" : words.tone === "bad" ? "bad" : words.tone === "info" ? "warn" : "neutral") : undefined,
      label: words?.label,
      amount: planMoney(s?.cents ?? i.cents),
    } as const;
  });
});
</script>

<template>
  <AppGroupedList as="ul" aria-label="Payments in the plan">
    <li v-for="r in rows" :key="r.n" data-testid="plan-installment">
      <AppGroupedRow :title="r.title" :meta="r.meta" :trailing="r.amount" :status="r.tone" :status-label="r.label" />
    </li>
  </AppGroupedList>
</template>
