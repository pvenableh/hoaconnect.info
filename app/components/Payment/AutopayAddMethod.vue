<script setup lang="ts">
/**
 * A new bank account or card for autopay, saved without paying
 * (docs/spec-payments-owner.md §4.4): Stripe's Payment Element in a
 * SetupIntent on the community's connected account (`setup-intent` route),
 * then the method is recorded and handed back to the sheet.
 */
import { loadStripe, type Stripe, type StripeElements } from "@stripe/stripe-js";
import { onThemeChange, stripeAppearance } from "../../utils/stripe-appearance";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string; method: "us_bank_account" | "card" }>();
const emit = defineEmits<{ added: [id: string] }>();

const host = ref<HTMLElement | null>(null);
const ready = ref(false);
const saving = useSaving();
/** Stripe has the method; only our own record of it is left. */
let confirmed = false;
const error = ref<string | null>(null);
const testMode = ref(false);
let stripe: Stripe | null = null;
let elements: StripeElements | null = null;
let setupIntentId = "";
let stopTheme: (() => void) | undefined;

const reasonOf = (err: any) => failureReason(err, "It could not be saved. Try again.");

onMounted(async () => {
  try {
    const res = await $fetch<{ clientSecret: string; setupIntentId: string; connectAccountId: string; livemode: boolean }>(
      "/api/stripe/connect/setup-intent",
      { method: "POST", body: { organizationId: props.orgId, method: props.method } },
    );
    setupIntentId = res.setupIntentId;
    testMode.value = !res.livemode;
    stripe = await loadStripe(stripePublicKeyFor(!res.livemode), { stripeAccount: res.connectAccountId });
    if (!stripe) throw new Error("Failed to load Stripe");
    elements = stripe.elements({ clientSecret: res.clientSecret, appearance: stripeAppearance() });
    const element = elements.create("payment", { wallets: { applePay: "never", googlePay: "never", link: "never" } } as any);
    stopTheme = onThemeChange(() => elements?.update({ appearance: stripeAppearance() }));
    element.on("ready", () => (ready.value = true));
    element.mount(host.value!);
  } catch (err) {
    error.value = reasonOf(err);
  }
});

async function save() {
  const s = stripe;
  const fields = elements;
  if (!s || !fields) return;
  await saving.run(async () => {
    error.value = null;
    try {
      if (!confirmed) {
        const { error: refused, setupIntent } = await s.confirmSetup({
          elements: fields,
          confirmParams: { return_url: window.location.href },
          redirect: "if_required",
        });
        if (refused) throw refused;
        if (setupIntent?.status !== "succeeded") throw new Error("Your bank still needs to check this account. Choose another way for now.");
        confirmed = true;
      }
      const saved = await $fetch<{ id: string }>("/api/stripe/connect/setup-intent", {
        method: "POST",
        body: { organizationId: props.orgId, setupIntentId },
      });
      emit("added", saved.id);
    } catch (err) {
      error.value = reasonOf(err);
    }
  });
}

onBeforeUnmount(() => {
  stopTheme?.();
  elements?.getElement("payment")?.destroy();
});
</script>

<template>
  <div :ref="saving.root" class="space-y-3" data-testid="autopay-add">
    <PaymentTestFills v-if="testMode" :method="method" />
    <div v-if="!ready && !error" class="flex justify-center py-6"><div class="spinner-ios" /></div>
    <div ref="host" />
    <p v-if="error" class="text-sm text-destructive" role="alert" data-testid="autopay-add-error">{{ error }}</p>
    <AppButton v-if="ready" type="button" variant="outline" class="w-full" :saving="saving.is()" data-testid="autopay-add-save" @click="save">
      {{ method === "card" ? "Save Card" : "Save Bank Account" }}
    </AppButton>
  </div>
</template>
