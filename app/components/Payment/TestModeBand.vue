<script setup lang="ts">
// The "Test mode" band (docs/spec-payments-exact.md §7): on money screens,
// receipts and statements of a community whose payments run in Stripe test
// mode. Wraps the existing badge with the one sentence that matters. Renders
// nothing for a live community.
import { TEST_MODE_NOTICE } from "#core/shared/billing/stripe-mode";

const props = defineProps<{
  /** The community; its own mode decides. Without it, the platform's. */
  orgId?: string | null;
  /** Already known (a receipt row's livemode, a statement's answer): skips the read. */
  testMode?: boolean;
}>();

const { testMode: orgTestMode } = usePaymentsMode(() => (props.testMode === undefined ? props.orgId : null));
const show = computed(() => props.testMode ?? orgTestMode.value);
</script>

<template>
  <div
    v-if="show"
    class="flex flex-wrap items-center gap-2 rounded-md bg-warning/15 px-3 py-2 text-sm t-text"
    role="status"
    data-testid="test-mode-band"
  >
    <PaymentStripeModeBadge :test-mode="true" />
    <span>{{ TEST_MODE_NOTICE }} Payments here use Stripe's test cards and test bank.</span>
  </div>
</template>
