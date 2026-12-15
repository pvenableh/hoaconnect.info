<!--
  PayoutMapBankForm — the project's wrapper around Stripe.js's bank account
  token (docs/spec-fund-routing.md §5, D-174). The routing and account numbers
  are typed here and handed straight to `stripe.createToken('bank_account')`
  in the browser; only the `btok_…` Stripe answers is passed on, to `add`. The
  numbers never go to our server and are never logged. They stay in the form
  while the account is added, so a refusal loses nothing (a token works once,
  and trying again needs them), and are cleared once it is added or the form
  closes. Loaded with the platform's publishable key of the community's mode
  (not the connected account's): the platform adds the account by API.
-->
<script setup lang="ts">
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  testMode: boolean;
  /** Adds the account from the token. What it throws shows here, over the kept values. */
  add: (token: { id: string; last4: string | null; bankName: string | null }) => Promise<void>;
}>();
const emit = defineEmits<{ cancel: [] }>();

const holder = ref("");
const holderType = ref<"company" | "individual">("company");
const routing = ref("");
const account = ref("");
const accountAgain = ref("");
const saving = useSaving();
const error = ref("");

const digits = (v: string) => v.replace(/\D/g, "");
const routingOk = computed(() => /^\d{9}$/.test(digits(routing.value)));
const accountOk = computed(() => /^\d{4,17}$/.test(digits(account.value)));
const matches = computed(() => digits(account.value) === digits(accountAgain.value));
const ready = computed(() => !!holder.value.trim() && routingOk.value && accountOk.value && matches.value);

let stripe: Stripe | null = null;
function clearNumbers() {
  routing.value = "";
  account.value = "";
  accountAgain.value = "";
}
onBeforeUnmount(clearNumbers);

async function submit() {
  if (!ready.value) return;
  await saving.run(async () => {
    error.value = "";
    try {
      stripe ??= await loadStripe(stripePublicKeyFor(props.testMode));
      if (!stripe) throw new Error("Stripe didn't load. Check your connection and try again.");
      const { token, error: err } = await stripe.createToken("bank_account", {
        country: "US",
        currency: "usd",
        routing_number: digits(routing.value),
        account_number: digits(account.value),
        account_holder_name: holder.value.trim(),
        account_holder_type: holderType.value,
      });
      if (err || !token) throw new Error(failureReason(err, "Stripe didn't accept that bank account."));
      await props.add({ id: token.id, last4: token.bank_account?.last4 ?? null, bankName: token.bank_account?.bank_name ?? null });
      clearNumbers();
    } catch (e: any) {
      error.value = failureReason(e, "That didn't work.");
    }
  });
}
</script>

<template>
  <form :ref="saving.root" class="space-y-4" novalidate autocomplete="off" data-testid="payout-bank-form" @submit.prevent="submit">
    <p class="text-sm t-text-muted">
      The numbers go straight to Stripe, our payment processor. HOA Connect never sees or keeps them; we keep the bank's name and the last 4 digits.
    </p>
    <p v-if="testMode" class="text-sm text-info">Test mode: use routing 110000000 and account 000123456789.</p>
    <div class="space-y-1.5">
      <Label for="pb-holder">Name on the account</Label>
      <AppInput id="pb-holder" v-model="holder" maxlength="100" placeholder="e.g. Lenox Condominium Association" />
    </div>
    <div class="space-y-1.5">
      <Label for="pb-type">Account holder</Label>
      <select id="pb-type" v-model="holderType" class="w-full px-3 py-2 border rounded-md bg-background">
        <option value="company">The association</option>
        <option value="individual">A person</option>
      </select>
    </div>
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="space-y-1.5">
        <Label for="pb-routing">Routing number</Label>
        <AppInput id="pb-routing" v-model="routing" inputmode="numeric" maxlength="9" autocomplete="off" data-private />
      </div>
      <div class="space-y-1.5">
        <Label for="pb-account">Account number</Label>
        <AppInput id="pb-account" v-model="account" inputmode="numeric" maxlength="17" autocomplete="off" data-private />
      </div>
    </div>
    <div class="space-y-1.5">
      <Label for="pb-account-again">Account number again</Label>
      <AppInput id="pb-account-again" v-model="accountAgain" inputmode="numeric" maxlength="17" autocomplete="off" data-private />
      <p v-if="accountAgain && !matches" class="text-sm text-warning">The account numbers don't match.</p>
    </div>
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
    <div class="flex justify-end gap-2">
      <AppButton type="button" variant="outline" @click="emit('cancel')">Cancel</AppButton>
      <AppButton type="submit" :saving="saving.is()" saving-label="Adding…" :disabled="!ready">Add Bank Account</AppButton>
    </div>
  </form>
</template>
