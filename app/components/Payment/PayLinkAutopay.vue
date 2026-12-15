<!--
  PaymentPayLinkAutopay — "Turn on autopay" after paying from a link
  (docs/spec-pay-link.md §5.2, §3.5): after a payment, and where the receipt
  email's button lands. The link's account route decides what a tap does; the
  visitor never types an address.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ token: string; hasAccount: boolean }>();

const open = ref(true);
const saving = useSaving();
const words = ref("");
/** Said over the button, which stays to be tried again. */
const failed = ref("");

async function go() {
  await saving.run(async () => {
    words.value = "";
    failed.value = "";
    try {
      const res = await $fetch<{ next: "sign_in" | "check_email" | "ask_association"; url?: string }>(`/api/pay/${encodeURIComponent(props.token)}/account`, { method: "POST", body: {} });
      if (res.next === "sign_in" && res.url) await navigateTo(res.url);
      else words.value = res.next === "check_email" ? "Check your email for a link to create your account." : "The association has no email for this home. Ask them to invite you.";
    } catch (e: any) {
      failed.value = failureReason(e, "That did not work. Try again in a few minutes.");
    }
  });
}
</script>

<template>
  <div v-if="open" :ref="saving.root" class="ios-card space-y-3 p-4" data-testid="paylink-autopay">
    <p class="type-card">Turn on autopay</p>
    <p class="type-meta">Next month pays itself on the due date. You'll need an account.</p>
    <p v-if="words" class="text-sm t-text" role="status">{{ words }}</p>
    <p v-if="failed" class="text-sm text-destructive" role="alert" data-testid="paylink-account-failed">{{ failed }}</p>
    <AppButton v-if="!words" type="button" class="h-11 w-full" :saving="saving.is()" saving-label="One moment…" data-testid="paylink-account" @click="go">
      {{ hasAccount ? "Sign In" : "Create Your Account" }}
    </AppButton>
    <AppButton type="button" variant="ghost" class="h-11 w-full" data-testid="paylink-not-now" @click="open = false">Not Now</AppButton>
  </div>
</template>
