<template>
  <form id="payment-form" @submit.prevent="handleSubmit">
    <!-- A refusal (403: the demo, or a community not taking payments) is a
         notice, not a failure: it was red and titled "Payment Error" before
         anything had been tried. -->
    <div
      v-if="error && error.refused"
      class="mb-4 rounded-md t-bg-subtle p-4"
      data-testid="payment-refused"
    >
      <div class="flex items-start">
        <Icon name="lucide:info" class="h-5 w-5 t-text-muted mt-0.5 mr-3 shrink-0" />
        <p class="text-sm t-text-secondary">{{ error.message }}</p>
      </div>
    </div>
    <p v-else-if="error" class="mb-4 text-sm text-destructive" role="alert" data-testid="payment-error">
      {{ error.message }}
      <AppButton v-if="!isElementReady" type="button" variant="link" class="h-11 px-1" @click="start">Try again</AppButton>
    </p>

    <!-- Loading State -->
    <div
      v-if="isElementLoading"
      class="w-full flex justify-center items-center py-12"
    >
      <div class="flex items-center space-x-2">
        <div
          class="animate-spin rounded-full h-6 w-6 border-b-2 border-[var(--theme-text-primary)]"
        ></div>
        <span class="text-sm t-text-secondary"
          >Loading payment form...</span
        >
      </div>
    </div>

    <!-- Stripe Payment Element -->
    <div v-show="!isElementLoading">
      <!-- A community in Stripe test mode: the test card and bank, one tap each (spec-payments-exact §7). -->
      <PaymentTestFills v-if="testMode && (!props.clientSecret || props.livemode !== null)" :method="props.paymentType" class="mb-4" />
      <div id="payment-element" />

      <div :class="externalSubmit ? 'mt-2' : 'mt-6 space-y-4'">
        <AppButton
          v-if="!externalSubmit"
          type="submit"
          class="w-full"
          :disabled="!isElementReady || isSubmitting"
        >
          <Icon
            v-if="!isSubmitting"
            name="heroicons:lock-closed"
            class="mr-2 h-4 w-4"
          />
          <div v-if="isSubmitting" class="flex items-center">
            <div
              class="animate-spin rounded-full h-4 w-4 border-b-2 border-current mr-2"
            ></div>
            Processing Payment...
          </div>
          <span v-else>{{ submitButtonText }}</span>
        </AppButton>

        <p
          v-if="isElementReady"
          class="text-xs t-text-secondary text-center"
        >
          <Icon
            name="heroicons:shield-check"
            class="inline-block w-4 h-4 mr-1"
          />
          Secure payment processed by Stripe
        </p>
      </div>
    </div>
  </form>
</template>

<script setup lang="ts">
import { loadStripe } from "@stripe/stripe-js";
import type { Stripe, StripeElements } from "@stripe/stripe-js";
import { onThemeChange, stripeAppearance } from "../../utils/stripe-appearance";

const props = defineProps({
  paymentType: {
    type: String as PropType<"card" | "us_bank_account">,
    default: null,
    validator: (value: string) => ["card", "us_bank_account"].includes(value),
  },
  // Empty on a pay link, where nobody is signed in: Stripe's own fields then
  // ask for what the method needs.
  email: {
    type: String,
    default: "",
    validator: (value: string) => value === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
  },
  amount: {
    type: [Number, String],
    required: true,
    validator: (value: number | string) => Number(value) > 0,
  },
  metadata: {
    type: Object as PropType<Record<string, any>>,
    default: () => ({}),
  },
  returnUrl: {
    type: String,
    default: null,
  },
  // When provided, use this client secret directly (e.g. a subscription's
  // PaymentIntent) instead of creating a dues PaymentIntent on mount. This keeps
  // the component reusable across the dues flow (no prop) and subscription checkout.
  clientSecret: {
    type: String,
    default: null,
  },
  // Show the result in place (the pay sheet) instead of going to the return URL.
  inPlace: {
    type: Boolean,
    default: false,
  },
  // The mode of the intent the sheet made (the community's), so Stripe.js loads
  // with that mode's key. Null for a subscription's platform intent.
  livemode: {
    type: Boolean as PropType<boolean | null>,
    default: null,
  },
  // A direct charge on the community's connected account (D-1): Stripe.js
  // confirms it as that account.
  stripeAccount: {
    type: String as PropType<string | null>,
    default: null,
  },
  // The pay sheet pins its own Pay button to the sheet's foot
  // (form="payment-form") and follows `state` for when it may be pressed.
  externalSubmit: {
    type: Boolean,
    default: false,
  },
  // Card only: called with the payment method before the card is confirmed so
  // the sheet can re-price a debit or prepaid card (D-A). Returns the intent's
  // total in cents.
  reprice: {
    type: Function as PropType<(paymentMethodId: string) => Promise<number>>,
    default: undefined,
  },
  // Run before the payment is confirmed: a pay link brings its intent up to
  // what the page shows, through its own route. A throw stops the payment.
  beforeConfirm: {
    type: Function as PropType<() => Promise<void>>,
    default: undefined,
  },
  // With no `clientSecret`: Stripe's fields are drawn for `amount` and
  // `paymentType` alone (a deferred intent), and this makes the intent when
  // Pay is pressed, answering its client secret. The pay link uses it, so
  // opening the page makes no payment (spec-pay-link §4).
  deferredIntent: {
    type: Function as PropType<() => Promise<string>>,
    default: undefined,
  },
});

const emit = defineEmits<{
  success: [paymentIntentId: string, status: string];
  // A bank entered by hand waits for its microdeposits (§3.6): Stripe's page to finish on.
  verify: [url: string];
  error: [error: Error];
  state: [state: { ready: boolean; submitting: boolean }];
}>();

const config = useRuntimeConfig();

// State
const isElementLoading = ref(true);
const isElementReady = ref(false);
const isSubmitting = ref(false);
const error = ref<{ title: string; message: string; refused?: boolean } | null>(null);
// The community's Stripe mode, from the intent the server made (spec-payments-exact §7).
const testMode = ref(props.livemode === false);

let stripe: Stripe | null = null;
let elements: StripeElements | null = null;
let stopThemeWatch: (() => void) | undefined;

watch(
  [isElementReady, isSubmitting],
  ([ready, submitting]) => emit("state", { ready, submitting }),
  { immediate: true },
);

// Computed
const submitButtonText = computed(() => {
  if (isSubmitting.value) return `Processing Payment...`;
  return `Pay ${formatAmount(Number(props.amount))}`;
});

const defaultReturnUrl = computed(() => {
  // Always absolute: Stripe needs a full URL and `new URL` throws on a path.
  const url = new URL(props.returnUrl || "/payments", window.location.origin).toString();
  // The confirmation page reads the intent back with the same mode's key.
  if (!testMode.value || config.public.stripeTestMode === true) return url;
  return `${url}${url.includes("?") ? "&" : "?"}stripe_mode=test`;
});

// Methods
const formatAmount = (amount: number) => {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(amount / 100);
};

// The server says why it refused ("Payments are disabled in the demo.", "Amount
// must be at least $0.50"); show that rather than a generic line.
const serverReason = (err: any): string | null => {
  const details = err?.data?.data?.details;
  if (typeof details === "string" && details) return details;
  const msg = err?.data?.message;
  return typeof msg === "string" && msg ? msg.replace(/^Payment intent creation failed:\s*/, "") : null;
};

const handleError = (message: string, err: any = null) => {
  console.error("Payment Error:", err || message);
  const status = err?.statusCode ?? err?.response?.status;
  error.value = {
    title: "Payment Error",
    message: message,
    refused: status === 403,
  };
  isSubmitting.value = false;
  emit("error", err || new Error(message));
};

const deferred = (): boolean => !props.clientSecret && !!props.deferredIntent;

const setupStripeElement = async (clientSecret: string | null) => {
  if (!clientSecret && !deferred()) {
    throw new Error("Missing client secret for Stripe Elements");
  }

  if (!stripe) {
    throw new Error("Stripe not initialized");
  }

  try {
    const options = {
      ...(clientSecret
        ? { clientSecret }
        : { mode: "payment" as const, amount: Math.max(1, Math.round(Number(props.amount) || 0)), currency: "usd", paymentMethodTypes: [props.paymentType] }),
      appearance: stripeAppearance(),
      ...(props.email ? { fields: { billingDetails: { email: props.email } } } : {}),
    };

    // A card is re-priced before it is confirmed (D-A), which needs the payment
    // method made first: Stripe wants that said when Elements is created.
    // Two shapes (an intent's secret, or a deferred amount): Stripe's overloads take one at a time.
    elements = stripe.elements({
      ...options,
      ...(props.reprice && props.paymentType === "card" ? { paymentMethodCreation: "manual" as const } : {}),
    } as any);
    // Wallets have their own buttons above the methods, and Link is not offered
    // (its "Bank $5 back" tab showed under Card). The one method the sheet
    // chose is shown open: collapsed, it cost a tap before any field (plan §9).
    const paymentElement = elements.create("payment", {
      wallets: { applePay: "never", googlePay: "never", link: "never" },
      layout: { type: "accordion", defaultCollapsed: false },
    } as any);
    stopThemeWatch?.();
    stopThemeWatch = onThemeChange(() => elements?.update({ appearance: stripeAppearance() }));

    paymentElement.on("ready", () => {
      isElementReady.value = true;
      isElementLoading.value = false;
    });

    paymentElement.on("change", (event: any) => {
      const e: any = event;
      if (e.error) {
        handleError(e.error.message);
      } else {
        error.value = null;
      }
    });

    paymentElement.mount("#payment-element");
  } catch (err: any) {
    handleError("Failed to setup payment form", err);
    throw err;
  }
};

const handleSubmit = async () => {
  try {
    if (!stripe || !elements) {
      throw new Error("Stripe not initialized");
    }

    if (isSubmitting.value) {
      return;
    }

    error.value = null;
    isSubmitting.value = true;

    if (props.beforeConfirm) {
      await props.beforeConfirm();
      await (elements as any).fetchUpdates?.();
    }

    // A card is re-priced first (D-A): its funding is only known once Stripe
    // has the payment method. The total can only go down (no fee on debit); a
    // higher one is shown and not charged.
    const isDeferred = deferred();
    const manualCard = !!props.reprice && props.paymentType === "card";
    if (isDeferred || manualCard) {
      const submitted = await elements.submit();
      if (submitted.error) throw submitted.error;
    }
    let paymentMethodId: string | null = null;
    if (manualCard) {
      const created = await stripe.createPaymentMethod({
        elements,
        ...(props.email ? { params: { billing_details: { email: props.email } } } : {}),
      });
      if (created.error) throw created.error;
      paymentMethodId = created.paymentMethod.id;
    }
    // A deferred intent is made now, once the fields are complete.
    const clientSecret = isDeferred ? await props.deferredIntent!() : props.clientSecret;
    if (manualCard && paymentMethodId) {
      const total = await props.reprice!(paymentMethodId);
      if (total > Number(props.amount)) {
        throw new Error(`The amount changed to ${formatAmount(total)}. Check it and pay again.`);
      }
    }

    // confirmPayment redirects only when the method needs it (3DS, a bank
    // redirect); otherwise it returns and the sheet shows the result itself.
    const { error: stripeError, paymentIntent } = await stripe.confirmPayment({
      ...(paymentMethodId ? { clientSecret } : isDeferred ? { elements, clientSecret } : { elements }),
      confirmParams: {
        return_url: defaultReturnUrl.value,
        ...(paymentMethodId
          ? { payment_method: paymentMethodId }
          : props.email
            ? { payment_method_data: { billing_details: { email: props.email } } }
            : {}),
      },
      redirect: "if_required",
    } as any);

    if (stripeError) {
      throw stripeError;
    }

    if (paymentIntent) {
      if (paymentIntent.status === "succeeded" || paymentIntent.status === "processing") {
        if (props.inPlace) {
          // The pay sheet shows the result itself.
          isSubmitting.value = false;
          emit("success", paymentIntent.id, paymentIntent.status);
        } else {
          // Subscription checkout: on to the return page, as before.
          const returnUrl = new URL(defaultReturnUrl.value);
          returnUrl.searchParams.set("payment_intent", paymentIntent.id);
          returnUrl.searchParams.set("payment_intent_client_secret", paymentIntent.client_secret || "");
          returnUrl.searchParams.set("redirect_status", "succeeded");
          window.location.href = returnUrl.toString();
        }
      } else if (
        paymentIntent.status === "requires_action" &&
        paymentIntent.next_action?.type === "verify_with_microdeposits"
      ) {
        isSubmitting.value = false;
        emit("verify", (paymentIntent.next_action as any).verify_with_microdeposits?.hosted_verification_url ?? "");
      } else if (paymentIntent.status === "requires_action") {
        throw new Error("Additional verification required. Please try again.");
      } else {
        throw new Error(`Payment not completed. Status: ${paymentIntent.status}`);
      }
    }
  } catch (err: any) {
    handleError(err.message || "Payment failed", err);
  }
};

// Initialize
const start = async () => {
  try {
    error.value = null;
    isElementLoading.value = true;
    // The sheet makes the intent (one per sheet) and hands its secret in; a
    // subscription's platform intent has no `livemode` and uses the platform key.
    const clientSecret = props.clientSecret;
    if (!clientSecret && !deferred()) throw new Error("Missing client secret for Stripe Elements");
    let publicKey = config.public.stripePublicKey as string | undefined;
    if (typeof props.livemode === "boolean") {
      testMode.value = !props.livemode;
      publicKey = stripePublicKeyFor(testMode.value);
    }
    if (!publicKey) {
      throw new Error("Stripe public key not configured");
    }

    stripe = await loadStripe(publicKey, props.stripeAccount ? { stripeAccount: props.stripeAccount } : undefined);
    if (!stripe) {
      throw new Error("Failed to load Stripe");
    }

    // Setup Stripe Elements with client secret
    await setupStripeElement(clientSecret);
  } catch (err: any) {
    isElementLoading.value = false;
    handleError(serverReason(err) || "Payment setup failed", err);
  }
};
onMounted(start);

// A deferred intent's fields follow the amount the page shows.
watch(
  () => Number(props.amount),
  (amount) => {
    if (deferred() && elements && amount > 0) elements.update({ amount: Math.round(amount) } as any);
  },
);

// "Use this next time" changed on the same intent: Stripe's fields read it again
// (the bank mandate words), keeping what was typed.
defineExpose({
  refresh: () => (elements as any)?.fetchUpdates?.(),
});

// Cleanup
onBeforeUnmount(() => {
  stopThemeWatch?.();
  if (elements) {
    const paymentElement = elements.getElement("payment");
    paymentElement?.destroy();
  }
});
</script>

<style scoped>
#payment-form {
  width: 100%;
  max-width: 600px;
  margin: 0 auto;
}

#payment-element {
  min-height: 100px;
}
</style>
