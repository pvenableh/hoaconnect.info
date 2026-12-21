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
const off = ref<"quickbooks" | "off" | null>(null);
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
          :title="off === 'quickbooks' ? 'QuickBooks keeps these books' : 'The pack is not available'"
          :description="off === 'quickbooks' ? 'While the community runs its books in QuickBooks, read them there. Financial reports are below.' : 'Ask the community’s admin to check your access.'"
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
