<script setup lang="ts">
/**
 * Go live with payments (package 5.4, spec-payments-onboarding §5): the same
 * steps the setup checklist shows, on their own page, so they stay reachable
 * after the community goes live.
 */
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
useHead({ title: "Go live with payments" });
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Go live with payments" :back-to="buildOrgPath('/admin/payments')" back-label="Payments">
        <template #actions><GuidePanel screen="go-live" /></template>
      </AppPageHeader>
      <PaymentTestModeBand :org-id="selectedOrgId" />
      <HomePaymentsLaunch v-if="selectedOrgId" :org-id="selectedOrgId" />
    </PageContainer>
  </div>
</template>
