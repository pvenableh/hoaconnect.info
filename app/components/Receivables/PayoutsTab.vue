<!--
  PayoutsTab — the Receivables › Payouts tab (docs/spec-payments-desk.md §7.3):
  each Stripe payout with its arrival, amount, account, status and whether the
  bank shows it. A row opens the payout's record.
-->
<script setup lang="ts">
import { errorOf, money } from "~/components/Bank/bank";
import { PAYOUT_STATUS, payoutMetaWords, usePayoutsVersion, withStripeNowWords, type PayoutList } from "~/components/Bank/payouts";

const props = defineProps<{ orgId: string; version: number }>();

const { open: openPayout } = useAppSlideOver("payout");
const payoutsVersion = usePayoutsVersion();
const { data, status, error, refresh } = useAsyncData(
  () => `receivables-payouts-${props.orgId}`,
  () => $fetch<PayoutList>("/api/org/money/payouts", { query: { orgId: props.orgId, held: "1" } }),
  { server: false, watch: [() => props.orgId, () => props.version, payoutsVersion] },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
</script>

<template>
  <section class="space-y-4" aria-labelledby="po-title" data-testid="payouts-panel">
    <h2 id="po-title" class="type-card t-text">Payouts</h2>
    <AppFactsLine v-if="!pending && !error && data?.held" data-testid="with-stripe-now">{{ withStripeNowWords(data.held) }}</AppFactsLine>
    <div v-if="pending" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading payouts" /></div>
    <AppEmptyState v-else-if="error" icon="lucide:banknote" title="Payouts aren't available" :description="errorOf(error)" size="sm">
      <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
    </AppEmptyState>
    <AppEmptyState v-else-if="!data?.payouts.length" icon="lucide:banknote" title="No payouts yet" description="Online payments reach your bank in a payout every few days." size="sm" />
    <AppGroupedList v-else class="payout-rows" as="ul" aria-label="Payouts">
      <li v-for="p in data.payouts" :key="p.id" :data-payout="p.id">
        <AppGroupedRow
          :title="money(p.amount)"
          :meta="payoutMetaWords(p)"
          :trailing="p.matched ? 'Matched' : 'Not matched'"
          :status="p.matched ? 'ok' : p.status === 'failed' ? 'bad' : 'neutral'"
          :status-label="p.matched ? 'Matched to the bank' : PAYOUT_STATUS[p.status].label"
          button
          @click="openPayout(p.id)"
        />
      </li>
    </AppGroupedList>
  </section>
</template>

<style scoped>
/* A row's second line is a sum: it wraps on a phone, never cut. */
.payout-rows :deep(.type-meta.truncate) {
  white-space: normal;
}
</style>
