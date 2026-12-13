<!--
  PaymentPayLinkAutopay — "Turn on autopay" after paying from a link
  (docs/spec-pay-link.md §5.2, §3.5): after a payment, and where the receipt
  email's button lands. The link's account route decides what a tap does; the
  visitor never types an address.
-->
<script setup lang="ts">
const props = defineProps<{ token: string; hasAccount: boolean }>();

const open = ref(true);
const busy = ref(false);
const words = ref("");

async function go() {
  if (busy.value) return;
  busy.value = true;
  words.value = "";
  try {
    const res = await $fetch<{ next: "sign_in" | "check_email" | "ask_association"; url?: string }>(`/api/pay/${encodeURIComponent(props.token)}/account`, { method: "POST", body: {} });
    if (res.next === "sign_in" && res.url) await navigateTo(res.url);
    else words.value = res.next === "check_email" ? "Check your email for a link to create your account." : "The association has no email for this home. Ask them to invite you.";
  } catch (e: any) {
    words.value = e?.data?.message || "That did not work. Try again in a few minutes.";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="ios-card space-y-3 p-4" data-testid="paylink-autopay">
    <p class="type-card">Turn on autopay</p>
    <p class="type-meta">Next month pays itself on the due date. You'll need an account.</p>
    <p v-if="words" class="text-sm t-text" role="status">{{ words }}</p>
    <AppButton v-else type="button" class="h-11 w-full" :disabled="busy" data-testid="paylink-account" @click="go">
      {{ hasAccount ? "Sign In" : "Create Your Account" }}
    </AppButton>
    <AppButton type="button" variant="ghost" class="h-11 w-full" data-testid="paylink-not-now" @click="open = false">Not Now</AppButton>
  </div>
</template>
