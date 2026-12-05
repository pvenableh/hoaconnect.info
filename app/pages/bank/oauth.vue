<script setup lang="ts">
/**
 * Where a bank's own sign-in sends the person back (docs/spec-bank-accounts.md
 * §6). It has no community slug, because Plaid takes only the exact redirect
 * URIs registered for it. The community and the link token were kept in
 * sessionStorage before Link opened; this page reopens Link with
 * `receivedRedirectUri`, finishes the connection and returns to Setup › Bank
 * accounts. Plaid's script loads here only because a real bank sign-in was
 * started: with nothing stored, nothing loads.
 */
import { LINK_STORE_KEY, errorOf, loadPlaidLink, type StoredLink } from "~/components/Bank/bank";

definePageMeta({ middleware: ["auth"], layout: "auth" });
useSeoMeta({ title: "Finishing your bank connection", robots: "noindex" });

const state = ref<"working" | "expired" | "failed">("working");
const message = ref("");

onMounted(async () => {
  const stored = ((): StoredLink | null => {
    try {
      return JSON.parse(sessionStorage.getItem(LINK_STORE_KEY) ?? "null");
    } catch {
      return null;
    }
  })();
  if (!stored?.linkToken || !stored.orgId || !stored.clientKey) {
    state.value = "expired";
    return;
  }
  const link = stored;
  try {
    const Plaid = await loadPlaidLink();
    Plaid.create({
      token: link.linkToken,
      receivedRedirectUri: window.location.href,
      onSuccess: async (publicToken, metadata) => {
        sessionStorage.removeItem(LINK_STORE_KEY);
        try {
          await $fetch("/api/org/bank/connections", {
            method: "POST",
            body: { orgId: link.orgId, publicToken, clientKey: link.clientKey, institutionName: metadata?.institution?.name ?? undefined },
          });
          await navigateTo(link.returnTo);
        } catch (e) {
          message.value = errorOf(e);
          state.value = "failed";
        }
      },
      onExit: async () => {
        sessionStorage.removeItem(LINK_STORE_KEY);
        await navigateTo(link.returnTo);
      },
    }).open();
  } catch (e) {
    message.value = errorOf(e);
    state.value = "failed";
  }
});
</script>

<template>
  <PageContainer class="space-y-6">
    <AppPageHeader title="Finishing your bank connection" />
    <div v-if="state === 'working'" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Finishing your bank connection" /></div>
    <div v-else class="ios-card">
      <AppEmptyState
        icon="lucide:landmark"
        :title="state === 'expired' ? 'This sign-in has expired' : 'The bank connection did not finish'"
        :description="state === 'expired' ? 'Start again from Setup, then Bank accounts. Nothing was connected.' : message"
        size="sm"
      />
    </div>
  </PageContainer>
</template>
