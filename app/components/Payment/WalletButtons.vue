<script setup lang="ts">
/**
 * Apple Pay and Google Pay: Stripe's Express Checkout Element above the
 * methods (docs/spec-payments-owner.md §3.4), on the community's connected
 * account. Drawn only when Stripe says a wallet is available. A wallet is a
 * card: it is priced as one, its sheet shows the card fee as its own line, and
 * the payment method is made first so the server can re-price its funding
 * before anything is confirmed (D-A). `prepare` makes and prices the intent.
 */
import { loadStripe } from "@stripe/stripe-js";
import type { Stripe, StripeElements } from "@stripe/stripe-js";
import type { Quote } from "#core/shared/billing/quote";
import { onThemeChange, stripeAppearance } from "../../utils/stripe-appearance";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  /** The card quote for what is ticked: what the wallet's sheet shows. */
  quote: Quote;
  stripeAccount: string;
  livemode: boolean;
  returnUrl?: string;
  /** Re-pricing: a tap is ignored until the amount is known. */
  busy?: boolean;
  prepare: (paymentMethodId: string) => Promise<{ clientSecret: string }>;
}>();
const emit = defineEmits<{
  success: [paymentIntentId: string, status: string];
  error: [message: string | null];
}>();

const host = ref<HTMLElement | null>(null);
const available = ref(false);
let stripe: Stripe | null = null;
let elements: StripeElements | null = null;
let element: any = null;
let stopThemeWatch: (() => void) | undefined;

// Holds the sheet around it while the wallet's payment goes through.
const saving = useSaving();
const confirm = (event: Parameters<typeof pay>[0]) => saving.run(() => pay(event));
async function pay(event: { paymentFailed?: (o: { reason: "fail" }) => void }) {
  try {
    emit("error", null);
    const submitted = await elements!.submit();
    if (submitted.error) throw submitted.error;
    const created = await stripe!.createPaymentMethod({ elements: elements! } as any);
    if (created.error) throw created.error;
    const { clientSecret } = await props.prepare(created.paymentMethod.id);
    const { error, paymentIntent } = await stripe!.confirmPayment({
      clientSecret,
      confirmParams: {
        payment_method: created.paymentMethod.id,
        return_url: new URL(props.returnUrl || "/payments", window.location.origin).toString(),
      },
      redirect: "if_required",
    } as any);
    if (error) throw error;
    if (paymentIntent?.status !== "succeeded" && paymentIntent?.status !== "processing") throw new Error("Payment not completed. Nothing was charged.");
    emit("success", paymentIntent.id, paymentIntent.status);
  } catch (err: any) {
    event.paymentFailed?.({ reason: "fail" });
    emit("error", failureReason(err, "Payment failed"));
  }
}

onMounted(async () => {
  try {
    stripe = await loadStripe(stripePublicKeyFor(!props.livemode), { stripeAccount: props.stripeAccount });
    if (!stripe || !host.value) return;
    elements = stripe.elements({
      mode: "payment",
      amount: props.quote.totalCents,
      currency: "usd",
      paymentMethodCreation: "manual",
      paymentMethodTypes: ["card"],
      appearance: stripeAppearance(),
    } as any);
    element = (elements as any).create("expressCheckout", {
      buttonHeight: 44,
      paymentMethods: { link: "never", amazonPay: "never", paypal: "never" },
    });
    element.on("ready", (e: { availablePaymentMethods?: Record<string, boolean> }) => {
      available.value = Object.values(e.availablePaymentMethods ?? {}).some(Boolean);
    });
    element.on("click", (e: { resolve: (o: unknown) => void }) => {
      if (props.busy) return;
      const q = props.quote;
      e.resolve({
        lineItems: [{ name: "Bills", amount: q.subtotalCents }, ...(q.feeCents > 0 ? [{ name: "Card fee", amount: q.feeCents }] : [])],
      });
    });
    element.on("confirm", confirm);
    element.mount(host.value);
    stopThemeWatch = onThemeChange(() => (elements as any)?.update({ appearance: stripeAppearance() }));
  } catch (err) {
    // No wallet buttons; the methods below still pay.
    console.warn("Wallet buttons unavailable", err);
  }
});

watch(
  () => props.quote.totalCents,
  (amount) => elements?.update({ amount }),
);

onBeforeUnmount(() => {
  stopThemeWatch?.();
  element?.destroy();
});
</script>

<template>
  <!-- Always laid out (Stripe measures it); takes no room until a wallet is there. -->
  <div :ref="saving.root" :class="available ? 'px-4 py-3' : 'h-0 overflow-hidden border-0'" data-testid="pay-wallets">
    <div ref="host" />
  </div>
</template>
