<script setup lang="ts">
/**
 * Opening balances (package 4.11, docs/spec-payments-desk.md §21): before the
 * books open, the setup (start date, bank statements, fund figures); after,
 * the record with the opening balance under review and its adjustments.
 * nav-gate as Payments; the route itself answers 403 to anyone without the
 * books view (admin, a board seat, the bookkeeper).
 */
import type { OpeningAnswer } from "~/components/Opening/opening";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
// From the checklist while setting up, Back goes there (useSetupBack).
const back = useSetupBack("/admin/payments", "Payments");

const { data, error, refresh } = await useAsyncData(
  `opening-${selectedOrgId.value}`,
  async () => (selectedOrgId.value ? await $fetch<OpeningAnswer>("/api/org/money/opening", { query: { orgId: selectedOrgId.value } }) : null),
  { watch: [selectedOrgId], server: false }
);
const setup = computed(() => !!data.value && data.value.state !== "open" && data.value.canWrite);
const errorWords = computed(() => failureReason(error.value, "Couldn't load the opening balances."));

useHead({ title: "Opening balances" });
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Opening balances"
        :back-to="back.to"
        :back-label="back.label">
        <template #actions><GuidePanel screen="opening" /></template>
      </AppPageHeader>
      <PaymentTestModeBand :org-id="selectedOrgId" />

      <p v-if="error" role="alert" class="text-sm text-destructive">{{ errorWords }}</p>
      <div v-else-if="!data" class="space-y-4">
        <div class="river-skeleton h-24 w-full" />
        <div class="river-skeleton h-48 w-full" />
      </div>
      <OpeningSetup v-else-if="setup" :org-id="selectedOrgId!" :record="data" @opened="refresh()" @saved="refresh()" />
      <p v-else-if="data.state !== 'open'" class="ios-card p-4 text-sm t-text-muted" data-testid="opening-not-open">
        The books are not opened yet. The treasurer or an admin opens them with a start date and the bank statements.
      </p>
      <OpeningRecord v-else :org-id="selectedOrgId!" :record="data" :reread="refresh" />
    </PageContainer>
  </div>
</template>
