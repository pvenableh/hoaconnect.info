<script setup lang="ts">
/**
 * Bookkeeping (docs/spec-payments-desk.md §20.4): the outside bookkeeper's page.
 * The Bookkeeper's Pack card, and Financial reports, where the grant also posts
 * (D-51). While QuickBooks keeps the books the pack is off (D-52) and the page
 * says so.
 */
import BookkeeperPackCard from "~/components/Payment/BookkeeperPackCard.vue";

const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
type Off = "quickbooks" | "other_system" | "off";
const off = ref<Off | null>(null);
const OFF_WORDS: Record<Off, { title: string; description: string }> = {
  quickbooks: { title: "QuickBooks keeps these books", description: "While the community runs its books in QuickBooks, read them there. Financial reports are below." },
  other_system: { title: "Another system keeps these books", description: "Bills and payments are kept in the community's other system, so there is no pack here. Financial reports are below." },
  off: { title: "The pack is not available", description: "Ask the community’s admin to check your access." },
};
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :back-to="buildOrgPath('/manage')"
        back-label="Queue"
        title="Bookkeeping"
        description="The monthly pack for your books, and the community's financial reports.">
        <template #actions><GuidePanel screen="bookkeeping" /></template>
      </AppPageHeader>
      <BookkeeperPackCard v-if="selectedOrgId && !off" :org-id="selectedOrgId" @unavailable="off = $event" />
      <div v-else-if="off" class="ios-card">
        <AppEmptyState
          icon="lucide:file-spreadsheet"
          :title="OFF_WORDS[off].title"
          :description="OFF_WORDS[off].description"
          size="sm"
        />
      </div>
      <section class="ios-card p-4 sm:p-5 flex items-center justify-between gap-3">
        <div class="min-w-0">
          <h2 class="type-card t-text">Financial reports</h2>
          <p class="text-sm t-text-muted">Budgets, statements and audits. Post what you prepare for the board or the owners.</p>
        </div>
        <AppButton as-child variant="outline" size="sm">
          <NuxtLink :to="buildOrgPath('/admin/financial-reports')">Open</NuxtLink>
        </AppButton>
      </section>
    </PageContainer>
  </div>
</template>
