<template>
  <form id="payment-form" @submit.prevent="handleSubmit">
    <!-- Error Alert -->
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
    <div
      v-else-if="error"
      class="mb-4 rounded-md border border-red-500 bg-red-50 p-4 dark:bg-red-900/20"
    >
      <div class="flex items-start">
        <Icon
          name="heroicons:exclamation-circle"
          class="h-5 w-5 text-red-500 mt-0.5 mr-3"
        />
        <div>
          <h3 class="text-sm font-medium text-red-800 dark:text-red-300">
            {{ error.title }}
          </h3>
          <p class="mt-1 text-sm text-red-700 dark:text-red-400">
            {{ error.message }}
          </p>
        </div>
      </div>
    </div>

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
      <PaymentTestFills v-if="testMode && !props.clientSecret" :method="props.paymentType" class="mb-4" />
      <div id="payment-element" class="mb-6" />

      <div class="mt-6 space-y-4">
        <AppButton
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
              class="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"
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

const props = defineProps({
  paymentType: {
    type: String as PropType<"card" | "us_bank_account">,
    default: null,
    validator: (value: string) => ["card", "us_bank_account"].includes(value),
  },
  email: {
    type: String,
    required: true,
    validator: (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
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
});

const emit = defineEmits<{
  success: [paymentIntentId: string];
  error: [error: Error];
}>();

const config = useRuntimeConfig();

// State
const isElementLoading = ref(true);
const isElementReady = ref(false);
const isSubmitting = ref(false);
const error = ref<{ title: string; message: string; refused?: boolean } | null>(null);
// The community's Stripe mode, from the intent the server made (spec-payments-exact §7).
const testMode = ref(false);

let stripe: Stripe | null = null;
let elements: StripeElements | null = null;

// Computed
const submitButtonText = computed(() => {
  if (isSubmitting.value) return `Processing Payment...`;
  return `Pay ${formatAmount(Number(props.amount))}`;
});

const defaultReturnUrl = computed(() => {
  const url = props.returnUrl || `${window.location.origin}/payment/confirmation`;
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

const createPaymentIntent = async () => {
  try {
    const data = await $fetch("/api/stripe/paymentintent", {
      method: "POST",
      body: {
        amount: props.amount,
        email: props.email,
        paymentType: props.paymentType,
        ...props.metadata,
      },
    });

    console.log("Payment Intent Response:", data);
    return data;
  } catch (err: any) {
    console.error("Payment Intent Error:", err);
    handleError(serverReason(err) || err.message || "Failed to create payment intent", err);
    throw err;
  }
};

const setupStripeElement = async (clientSecret: string) => {
  if (!clientSecret) {
    throw new Error("Missing client secret for Stripe Elements");
  }

  if (!stripe) {
    throw new Error("Stripe not initialized");
  }

  try {
    const options = {
      clientSecret,
      appearance: {
        variables: {
          colorPrimary: "#502989",
          colorBackground: "#ffffff",
          colorText: "#502989",
          colorDanger: "#df1b41",
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
          borderRadius: "8px",
          spacingUnit: "4px",
        },
        rules: {
          ".Label": {
            textTransform: "uppercase" as const,
            letterSpacing: "0.05em",
            fontSize: "12px",
            fontWeight: "600",
            marginBottom: "8px",
          },
          ".Input": {
            padding: "12px",
            fontSize: "14px",
            border: "1px solid #d1d5db",
          },
          ".Input:focus": {
            borderColor: "#502989",
            boxShadow: "0 0 0 3px rgba(80, 41, 137, 0.1)",
          },
          ".Error": {
            fontSize: "12px",
            marginTop: "4px",
          },
        },
      },
      fields: {
        billingDetails: {
          email: props.email,
        },
      },
    };

    elements = stripe.elements(options);
    const paymentElement = elements.create("payment");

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

    // confirmPayment can either redirect (for 3DS, ACH, etc.) or return directly
    // When it redirects, this code won't continue executing
    // When it returns directly (for simple card payments), we need to handle the result
    const { error: stripeError, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: {
        return_url: defaultReturnUrl.value,
        payment_method_data: {
          billing_details: {
            email: props.email,
          },
        },
      },
      redirect: 'if_required', // Only redirect if the payment method requires it
    });

    if (stripeError) {
      throw stripeError;
    }

    // If we get here, payment completed without redirect
    // This happens for some payment methods that don't require additional authentication
    if (paymentIntent) {
      if (paymentIntent.status === 'succeeded' || paymentIntent.status === 'processing') {
        // Payment successful or initiated (ACH) - redirect to return URL manually
        const returnUrl = new URL(defaultReturnUrl.value);
        returnUrl.searchParams.set('payment_intent', paymentIntent.id);
        returnUrl.searchParams.set('payment_intent_client_secret', paymentIntent.client_secret || '');
        returnUrl.searchParams.set('redirect_status', 'succeeded');
        window.location.href = returnUrl.toString();
      } else if (paymentIntent.status === 'requires_action') {
        // Additional action required - Stripe should have handled this with redirect
        throw new Error('Additional verification required. Please try again.');
      } else {
        throw new Error(`Payment not completed. Status: ${paymentIntent.status}`);
      }
    }
  } catch (err: any) {
    handleError(err.message || "Payment failed", err);
  }
};

// Initialize
onMounted(async () => {
  try {
    // Use a caller-provided client secret (subscription checkout: the
    // platform's own mode) or create a dues PaymentIntent on the fly, whose
    // mode is the community's: Stripe.js loads with that mode's key.
    let clientSecret: string = props.clientSecret;
    let publicKey = config.public.stripePublicKey as string | undefined;
    if (!clientSecret) {
      const intent = (await createPaymentIntent()) as { clientSecret: string; livemode?: boolean };
      clientSecret = intent.clientSecret;
      if (typeof intent.livemode === "boolean") {
        testMode.value = !intent.livemode;
        publicKey = stripePublicKeyFor(testMode.value);
      }
    }
    if (!publicKey) {
      throw new Error("Stripe public key not configured");
    }

    console.log("Initializing Stripe...");
    stripe = await loadStripe(publicKey);
    if (!stripe) {
      throw new Error("Failed to load Stripe");
    }

    // Setup Stripe Elements with client secret
    await setupStripeElement(clientSecret);
  } catch (err: any) {
    isElementLoading.value = false;
    handleError(serverReason(err) || "Payment setup failed", err);
  }
});

// Cleanup
onBeforeUnmount(() => {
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

/* Dark mode support */
:deep(.dark) #payment-element {
  color-scheme: dark;
}
</style>
