<!--
  PayoutsToConfirm — payouts with a bank row that could be theirs, on the Bank
  page's matches and in the phone's slot (docs/spec-payments-desk.md §7.3, §9).
  Nothing at all when there is nothing to confirm.
-->
<script setup lang="ts">
import { fdate } from "./bank";
import { payoutTitle, usePayoutsVersion, type PayoutList } from "./payouts";

const props = defineProps<{ orgId: string }>();

const emit = defineEmits<{ count: [n: number] }>();

const { open: openPayout } = useAppSlideOver("payout");
const version = usePayoutsVersion();
const { data } = useAsyncData<PayoutList | null>(
  () => `payouts-to-confirm-${props.orgId}`,
  () => $fetch<PayoutList>("/api/org/money/payouts", { query: { orgId: props.orgId } }).catch(() => null),
  { server: false, watch: [() => props.orgId, version], default: () => null },
);
const waiting = computed(() => (data.value?.payouts ?? []).filter((p) => !p.matched && p.candidates.length));
watch(waiting, (w) => emit("count", w.length), { immediate: true });
</script>

<template>
  <div v-if="waiting.length" class="space-y-2" data-testid="payouts-to-confirm">
    <h3 class="text-sm font-medium t-text">Payouts to Confirm</h3>
    <AppGroupedList as="ul" aria-label="Payouts to Confirm">
      <li v-for="p in waiting" :key="p.id" :data-payout="p.id">
        <AppGroupedRow :title="payoutTitle(p)" :meta="p.arrivalDate ? `Arrives ${fdate(p.arrivalDate)}` : undefined" button @click="openPayout(p.id)" />
        <div class="px-4 pb-3"><BankPayoutMatch :org-id="orgId" :payout="p" :can-match="data?.canMatch === true" /></div>
      </li>
    </AppGroupedList>
  </div>
</template>
