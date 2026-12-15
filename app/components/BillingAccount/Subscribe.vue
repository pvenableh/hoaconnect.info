<script setup lang="ts">
// Agency billing — initial subscribe flow (docs/plan-agency-multi-property-billing.md
// §7). Opens the account's ONE subscription (quantity = active property count),
// which counts for nothing until it is paid, and confirms the SetupIntent (trial) /
// PaymentIntent (no trial) inline with a Stripe Payment Element, against /api/stripe/billing-account/subscribe.
import { loadStripe } from "@stripe/stripe-js";
import type { Stripe, StripeElements } from "@stripe/stripe-js";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  accountId: string;
  /** The agency plan's prices. With both, the person picks; with one, that is the plan. */
  prices: { monthly?: string; yearly?: string };
  /** The interval shown first. */
  billingCycle?: "monthly" | "yearly" | null;
  email: string;
  name?: string;
  trialDays?: number;
}>();

const emit = defineEmits<{ success: []; error: [error: Error] }>();

const config = useRuntimeConfig();

type Cycle = "monthly" | "yearly";
const cycleItems = computed(() =>
  [
    { value: "monthly", label: "Monthly" },
    { value: "yearly", label: "Yearly" },
  ].filter((i) => props.prices[i.value as Cycle])
);
const first = props.billingCycle;
const cycle = ref<Cycle>(first && props.prices[first] ? first : props.prices.monthly ? "monthly" : "yearly");

const isElementLoading = ref(true);
const isElementReady = ref(false);
const saving = useSaving();
const error = ref<string | null>(null);
const subData = ref<{
  clientSecret: string;
  type: "setup_intent" | "payment_intent";
  seats: number;
  amountDueCents?: number | null;
} | null>(null);
const dueToday = computed(() => {
  const cents = subData.value?.amountDueCents;
  return cents ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100) : null;
});

let stripe: Stripe | null = null;
let elements: StripeElements | null = null;

const submitLabel = computed(() => {
  return props.trialDays && props.trialDays > 0
    ? `Start ${props.trialDays}-day trial`
    : "Subscribe";
});

const fail = (message: string, err?: any) => {
  console.error("[BillingAccount/Subscribe]", err || message);
  error.value = message;
  emit("error", err instanceof Error ? err : new Error(message));
};

const handleSubmit = async () => {
  if (!stripe || !elements || !subData.value) return;
  error.value = null;
  await saving.run(async () => {
    try {
      const returnUrl = `${window.location.origin}/billing/${props.accountId}`;
      if (subData.value.type === "setup_intent") {
        const { error: e, setupIntent } = await stripe.confirmSetup({
          elements,
          confirmParams: { return_url: returnUrl },
          redirect: "if_required",
        });
        if (e) throw e;
        if (setupIntent && setupIntent.status === "succeeded") return emit("success");
      } else {
        const { error: e, paymentIntent } = await stripe.confirmPayment({
          elements,
          confirmParams: { return_url: returnUrl },
          redirect: "if_required",
        });
        if (e) throw e;
        if (paymentIntent && ["succeeded", "processing"].includes(paymentIntent.status)) {
          return emit("success");
        }
      }
      fail("Stripe hasn't confirmed this yet. Check the card details and try again.");
    } catch (err: any) {
      // The attempt moved on without this form: another tab paid it, or it was
      // replaced or expired while the form sat open.
      const status = (err?.payment_intent ?? err?.setup_intent)?.status;
      if (status === "succeeded" || status === "processing") return emit("success");
      if (status === "canceled") {
        await openForm();
        if (!error.value) error.value = "This card form had expired, so nothing was charged. Here is a new one: enter the card again.";
        return;
      }
      fail(failureReason(err, "Payment failed"), err);
    }
  });
};

/** Which opening is the latest: an answer to an earlier one, or after leaving, is dropped. */
let opening = 0;

/** Draw the card form. Opening it again gets the same unfinished attempt, or a fresh one. */
const openForm = async () => {
  const mine = ++opening;
  const stale = () => mine !== opening;
  error.value = null;
  isElementLoading.value = true;
  isElementReady.value = false;
  elements?.getElement("payment")?.destroy();
  elements = null;
  try {
    const publicKey = config.public.stripePublicKey;
    if (!publicKey) throw new Error("Stripe public key not configured");
    stripe = await loadStripe(publicKey);
    if (stale()) return;
    if (!stripe) throw new Error("Failed to load Stripe");

    const res = await $fetch<{
      clientSecret: string;
      type: "setup_intent" | "payment_intent";
      seats: number;
      amountDueCents?: number | null;
    }>("/api/stripe/billing-account/subscribe", {
      method: "POST",
      body: {
        accountId: props.accountId,
        priceId: props.prices[cycle.value],
        billingCycle: cycle.value,
        trialDays: props.trialDays,
      },
    });
    if (stale()) return;
    if (!res.clientSecret) throw new Error("No client secret returned");
    subData.value = res;

    elements = stripe.elements({
      clientSecret: res.clientSecret,
      appearance: { variables: { borderRadius: "8px" } },
    });
    const paymentElement = elements.create("payment", {
      defaultValues: { billingDetails: { email: props.email, name: props.name } },
    });
    paymentElement.on("ready", () => {
      if (stale()) return;
      isElementReady.value = true;
      isElementLoading.value = false;
    });
    paymentElement.on("change", (ev: any) => {
      error.value = ev.error ? failureReason(ev.error, "Check the payment details.") : null;
    });
    paymentElement.mount("#billing-account-payment-element");
  } catch (err: any) {
    if (stale()) return;
    isElementLoading.value = false;
    fail(failureReason(err, "Payment setup failed"), err);
  }
};

onMounted(openForm);
// Another interval is another attempt: the server closes the one it replaces.
watch(cycle, openForm);

onBeforeUnmount(() => {
  opening++;
  elements?.getElement("payment")?.destroy();
});
</script>

<template>
  <form :ref="saving.root" class="space-y-4" @submit.prevent="handleSubmit">
    <AppSegmentedControl v-if="cycleItems.length > 1" v-model="cycle" :items="cycleItems" size="sm" label="Billing interval" />

    <p v-if="subData && !isElementLoading" class="text-sm t-text-secondary">
      Billing for <strong>{{ subData.seats }}</strong>
      {{ subData.seats === 1 ? "property" : "properties" }}, {{ cycle === "yearly" ? "billed yearly" : "billed monthly" }}.
      <template v-if="dueToday">{{ dueToday }} due today.</template>
    </p>

    <div
      v-if="error"
      class="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-700"
    >
      {{ error }}
    </div>

    <div v-if="isElementLoading" class="flex items-center gap-2 py-8 text-sm t-text-muted">
      <span class="spinner-ios" />
      Loading payment form…
    </div>

    <div v-show="!isElementLoading">
      <div id="billing-account-payment-element" class="mb-4 min-h-[100px]" />
      <!-- The shared Button rather than a hand-rolled one: its `default`
           variant is bg-primary, which IS the theme accent, so it follows the
           org's colour and both modes. The hand-rolled version was a fixed
           near-black that stayed near-black on a dark background. -->
      <AppButton
        type="submit"
        class="w-full"
        :saving="saving.is()"
        saving-label="Processing…"
        :disabled="!isElementReady"
      >
        {{ submitLabel }}
      </AppButton>
    </div>
  </form>
</template>
