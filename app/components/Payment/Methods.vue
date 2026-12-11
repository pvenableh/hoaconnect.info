<template>
  <div class="w-full flex flex-col payment-methods">
    <!-- A sheet that already titles the charge leaves this out (heading=false):
         "Make Payment", then the charge, then PAYMENT said it twice. -->
    <h1 v-if="heading" class="text-2xl font-bold mb-2 uppercase tracking-wider">Payment</h1>

    <!-- Paid: shown in the sheet, not on another page. -->
    <div v-if="done" class="text-center py-6" data-testid="pay-done">
      <Icon name="heroicons:check-circle" class="h-12 w-12 mx-auto mb-3 text-green-600" />
      <h2 class="text-xl font-bold mb-1">{{ done.status === "succeeded" ? "Payment received" : "Payment on its way" }}</h2>
      <p class="text-sm t-text-secondary mb-4">
        {{ done.status === "succeeded" ? `${formatMoney(done.totalCents)} was paid.` : `${formatMoney(done.totalCents)} is being processed by your bank. It can take a few days; your balance updates when it clears.` }}
      </p>
      <AppButton type="button" class="w-full" @click="emit('done')">Done</AppButton>
    </div>

    <template v-else>
      <!-- The server prices the payment (the quote): lines, then the fee as its own line, then the total. -->
      <div class="t-bg-subtle rounded-lg p-4 mb-6" data-testid="pay-quote">
        <div v-if="quote" class="space-y-1 mb-3 text-sm">
          <div v-for="line in quote.lines" :key="line.chargeId" class="flex justify-between gap-3">
            <span class="t-text-secondary">{{ line.title }}</span>
            <span class="tabular-nums">{{ formatMoney(line.cents) }}</span>
          </div>
          <div v-if="quote.feeCents > 0" class="flex justify-between gap-3" data-testid="pay-fee-line">
            <span class="t-text-secondary">{{ feeLabel }}</span>
            <span class="tabular-nums">{{ formatMoney(quote.feeCents) }}</span>
          </div>
          <div v-else-if="quote.absorbedFeeCents > 0" class="flex justify-between gap-3" data-testid="pay-fee-line">
            <span class="t-text-secondary">{{ feeLabel }}</span>
            <span>Covered by your community</span>
          </div>
        </div>
        <h5 class="text-lg font-semibold uppercase tracking-wide">
          <span class="t-text-secondary">Total:</span>
          <span class="ml-2" data-testid="pay-total">{{ quote ? formatMoney(quote.totalCents) : "…" }}</span>
        </h5>
        <p v-if="notice" class="text-sm mt-2" role="status" data-testid="pay-notice">{{ notice }}</p>
        <!-- The way to pay with no fee: the community's own instructions (a cheque). -->
        <p v-if="quote && quote.feeCents > 0 && paymentInstructions" class="text-xs t-text-secondary mt-3 whitespace-pre-line" data-testid="pay-no-fee-way">
          To pay with no fee: {{ paymentInstructions }}
        </p>
      </div>

      <div v-if="error" class="mb-4 rounded-md t-bg-subtle p-4" data-testid="pay-error">
        <p class="text-sm t-text-secondary">{{ error }}</p>
      </div>

      <!-- Payment Method Tabs -->
      <div class="payment-nav">
        <button
          @click.prevent="changePanel('bank', 1)"
          class="payment-nav-item"
          :class="{ active: panel === 'bank' }"
          type="button"
        >
          <Icon name="heroicons:building-library" class="h-5 w-5 mr-2" />
          <h5>Bank Account</h5>
        </button>
        <button
          @click.prevent="changePanel('card', 2)"
          class="payment-nav-item"
          :class="{ active: panel === 'card' }"
          type="button"
        >
          <Icon name="heroicons:credit-card" class="h-5 w-5 mr-2" />
          <h5>Credit Card</h5>
        </button>
      </div>

      <!-- Payment Forms: one intent for the sheet, updated when the method changes -->
      <div class="payment-container">
        <div v-if="pending" class="w-full flex justify-center py-12"><div class="spinner-ios" /></div>
        <Transition v-else-if="intent && quote" :name="animateName" mode="out-in">
          <PaymentStripeCard
            :key="panel"
            :payment-type="panel === 'bank' ? 'us_bank_account' : 'card'"
            :amount="quote.totalCents"
            :email="email"
            :client-secret="intent.clientSecret"
            :livemode="intent.livemode"
            in-place
            :return-url="returnUrl"
            :reprice="panel === 'card' ? repriceForCard : undefined"
            @success="handlePaymentSuccess"
            @error="handlePaymentError"
          />
        </Transition>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { Quote } from "#core/shared/billing/quote";

const props = defineProps({
  email: {
    type: String,
    required: true,
  },
  organizationId: {
    type: String,
    required: true,
  },
  chargeIds: {
    type: Array as PropType<string[]>,
    required: true,
  },
  // The owner whose charges these are, when the caller pays for them.
  memberId: {
    type: String,
    default: null,
  },
  returnUrl: {
    type: String,
    default: null,
  },
  heading: {
    type: Boolean,
    default: true,
  },
  description: {
    type: String,
    default: null,
  },
});

const emit = defineEmits<{
  success: [paymentIntentId: string];
  error: [error: Error];
  done: [];
}>();

type PayMethod = "us_bank_account" | "card";
interface Intent {
  id: string;
  clientSecret: string;
  livemode: boolean;
}

const panel = ref<"bank" | "card">("bank");
const previousPanelKey = ref(1);
const animateName = ref("slide-right");

const quote = ref<Quote | null>(null);
const paymentInstructions = ref<string | null>(null);
const intent = ref<Intent | null>(null);
const pending = ref(true);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const done = ref<{ status: string; totalCents: number } | null>(null);

const methodOf = (p: "bank" | "card"): PayMethod => (p === "bank" ? "us_bank_account" : "card");
const feeLabel = computed(() => (panel.value === "bank" ? "Bank fee" : "Card fee"));

const formatMoney = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);

const reasonOf = (err: any): string =>
  (typeof err?.data?.message === "string" && err.data.message) ||
  (typeof err?.statusMessage === "string" && err.statusMessage) ||
  err?.message ||
  "Payment setup failed";

const quoteBody = (method: PayMethod) => ({
  organizationId: props.organizationId,
  chargeIds: props.chargeIds,
  method,
  ...(props.memberId ? { memberId: props.memberId } : {}),
});

const showChanged = (next: Quote) => {
  quote.value = next;
  notice.value = `The amount changed to ${formatMoney(next.totalCents)}.`;
};

// The quote for a method (the sheet shows it), then the sheet's one intent:
// created the first time, updated after (the fee and the method change, the
// intent does not). A total that moved on the server (409 quote_changed) is
// shown and the intent is made at the new amount.
async function prepare(method: PayMethod) {
  const res = await $fetch<{ quote: Quote; paymentInstructions?: string | null }>("/api/org/money/quote", {
    method: "POST",
    body: quoteBody(method),
  });
  quote.value = res.quote;
  paymentInstructions.value = res.paymentInstructions ?? null;
  await syncIntent(method);
}

async function syncIntent(method: PayMethod, tries = 0): Promise<void> {
  try {
    const res = await $fetch<{ id: string; clientSecret: string; livemode?: boolean; quote?: Quote }>("/api/stripe/paymentintent", {
      method: "POST",
      body: {
        ...quoteBody(method),
        email: props.email,
        quoteTotalCents: quote.value!.totalCents,
        routeDuesToConnect: true,
        ...(props.description ? { description: props.description } : {}),
        ...(intent.value ? { paymentIntentId: intent.value.id } : {}),
      },
    });
    intent.value = { id: res.id, clientSecret: res.clientSecret, livemode: res.livemode !== false };
    if (res.quote) quote.value = res.quote;
  } catch (err: any) {
    const data = err?.data?.data;
    if (tries < 2 && err?.statusCode === 409 && data?.reason === "quote_changed" && data.quote) {
      showChanged(data.quote as Quote);
      return syncIntent(method, tries + 1);
    }
    if (tries < 2 && err?.statusCode === 409 && data?.reason === "intent_not_updatable") {
      intent.value = null;
      return syncIntent(method, tries + 1);
    }
    throw err;
  }
}

async function run(method: PayMethod) {
  pending.value = true;
  error.value = null;
  try {
    await prepare(method);
  } catch (err: any) {
    error.value = reasonOf(err);
    emit("error", err instanceof Error ? err : new Error(error.value));
  } finally {
    pending.value = false;
  }
}

function changePanel(newPanel: "bank" | "card", key: number) {
  if (newPanel === panel.value || pending.value) return;
  animateName.value = previousPanelKey.value < key ? "slide-left" : "slide-right";
  previousPanelKey.value = key;
  notice.value = null;
  panel.value = newPanel;
  run(methodOf(newPanel));
}

// D-A: a debit or prepaid card carries no card fee. Before the card is
// confirmed, the server reads its funding and re-prices the sheet's intent;
// the sheet shows the new amount. Returns the total the intent now holds.
async function repriceForCard(paymentMethodId: string): Promise<number> {
  const res = await $fetch<{ quote: Quote; intentAmountCents?: number }>("/api/org/money/quote", {
    method: "POST",
    body: { ...quoteBody("card"), paymentMethodId, ...(intent.value ? { paymentIntentId: intent.value.id } : {}) },
  });
  const was = quote.value?.totalCents ?? 0;
  quote.value = res.quote;
  if (res.quote.totalCents !== was) notice.value = `No card fee on this card. The total is ${formatMoney(res.quote.totalCents)}.`;
  return res.intentAmountCents ?? res.quote.totalCents;
}

const handlePaymentSuccess = (paymentIntentId: string, status = "succeeded") => {
  done.value = { status, totalCents: quote.value?.totalCents ?? 0 };
  emit("success", paymentIntentId);
};

const handlePaymentError = (err: Error) => {
  emit("error", err);
};

onMounted(() => run(methodOf(panel.value)));
</script>

<style scoped>
@reference 'tailwindcss';
.payment-methods {
  max-width: 800px;
  margin: 0 auto;
}

.payment-nav {
  @apply flex flex-row justify-around items-center mb-6 border-b;
  border-color: var(--theme-border-primary);
}

.payment-nav-item {
  @apply tracking-wider uppercase cursor-pointer mb-2 w-1/2 flex items-center justify-center relative py-3 px-4;
  @apply transition-all duration-300 ease-in-out;
  color: var(--theme-text-secondary);
  opacity: 0.6;
}

.payment-nav-item h5 {
  @apply text-center text-xs font-semibold;
}

.payment-nav-item::after {
  content: "";
  display: block;
  width: 0%;
  height: 2px;
  bottom: -1px;
  left: 50%;
  background: #502989;
  transition: all 0.3s ease-in-out;
  transform: translateX(-50%);
  @apply absolute;
}

.payment-nav-item.active {
  color: var(--theme-text-primary);
  opacity: 1;
}

@media (hover: hover) and (pointer: fine) {
  .payment-nav-item:hover {
    opacity: 1;
  }
}

.payment-nav-item.active::after {
  width: 80%;
}
@media (hover: hover) and (pointer: fine) {
  .payment-nav-item:hover::after {
    width: 80%;
  }
}

.payment-container {
  @apply flex flex-col justify-center items-center w-full overflow-hidden;
}

/* Slide Animations */
.slide-left-enter-active,
.slide-left-leave-active,
.slide-right-enter-active,
.slide-right-leave-active {
  transition: all 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}

.slide-left-enter-from {
  opacity: 0;
  transform: translateX(50px);
}

.slide-left-leave-to {
  opacity: 0;
  transform: translateX(-50px);
}

.slide-right-enter-from {
  opacity: 0;
  transform: translateX(-50px);
}

.slide-right-leave-to {
  opacity: 0;
  transform: translateX(50px);
}
</style>
