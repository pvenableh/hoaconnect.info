<script setup lang="ts">
// An amber "Stripe test mode" pill. Without `testMode` it follows the instance
// (STRIPE_MODE=test / non-prod); with it, a community's own mode
// (hoa_organizations.payments_test_mode, spec-payments-exact §7). Renders
// nothing in live mode. Exists to make test dry-runs unmistakable — especially
// when running test mode on the prod URL.
const props = defineProps<{ testMode?: boolean }>();
const testMode = computed(() => props.testMode ?? useRuntimeConfig().public.stripeTestMode === true);
</script>

<template>
  <span
    v-if="testMode"
    class="inline-flex items-center gap-1 rounded-md bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 px-2.5 py-1 text-xs font-semibold"
    title="Stripe is in test mode — no real charges. Use test cards (e.g. 4242 4242 4242 4242)."
  >
    <Icon name="lucide:flask-conical" class="w-3.5 h-3.5" />
    Stripe test mode
  </span>
</template>
