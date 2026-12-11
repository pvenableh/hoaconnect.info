<script setup lang="ts">
// Stripe's published test card and test bank, one tap each, in the pay sheet of
// a community in test mode only (docs/spec-payments-exact.md §7). Stripe's
// fields live in its own frame and can't be filled from the page, so a tap
// copies the value to paste in; everything else (date, CVC, ZIP) is shown.
import { toast } from "vue-sonner";
import { STRIPE_TEST_FILLS } from "#core/shared/billing/stripe-mode";

defineProps<{ method?: "card" | "us_bank_account" | null }>();

const card = STRIPE_TEST_FILLS.card;
const bank = STRIPE_TEST_FILLS.bank;

async function copy(value: string, what: string) {
  try {
    await navigator.clipboard.writeText(value.replace(/\s/g, ""));
    toast.success(`${what} copied`);
  } catch {
    toast.error(`Couldn't copy. Type ${value}.`);
  }
}
</script>

<template>
  <div class="rounded-md bg-warning/15 p-3 space-y-2 text-sm" data-testid="test-fills">
    <p class="flex items-center gap-2 t-text">
      <PaymentStripeModeBadge :test-mode="true" />
      Use Stripe's test details. No real money moves.
    </p>
    <div v-if="method !== 'us_bank_account'" class="flex flex-wrap items-center gap-2">
      <AppButton type="button" size="sm" variant="secondary" data-testid="test-fill-card" @click="copy(card.number, 'Test card')">
        <Icon name="lucide:credit-card" class="mr-1.5 h-4 w-4" />
        Test card {{ card.number }}
      </AppButton>
      <span class="t-text-secondary">Expiry {{ card.expiry }} · CVC {{ card.cvc }} · ZIP {{ card.zip }}</span>
    </div>
    <div v-if="method !== 'card'" class="flex flex-wrap items-center gap-2">
      <AppButton type="button" size="sm" variant="secondary" data-testid="test-fill-routing" @click="copy(bank.routing, 'Test routing number')">
        <Icon name="lucide:landmark" class="mr-1.5 h-4 w-4" />
        Routing {{ bank.routing }}
      </AppButton>
      <AppButton type="button" size="sm" variant="secondary" data-testid="test-fill-account" @click="copy(bank.account, 'Test account number')">
        Account {{ bank.account }}
      </AppButton>
      <span class="t-text-secondary">Or pick "Test Institution" when Stripe asks for your bank.</span>
    </div>
  </div>
</template>
