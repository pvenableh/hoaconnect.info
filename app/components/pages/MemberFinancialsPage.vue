<script setup lang="ts">
/**
 * Financials (docs/spec-finance-levels.md §6): what the board has published for
 * owners, newest fiscal year first, each opening its PDF through the asset
 * proxy and labelled by where it came from. A year picker narrows the list.
 * Reads GET /api/org/financial-reports (the owner shape; the server decides who
 * is a member and hides drafts and board-only reports).
 */
import ReportRow, { type ReportItem } from "~/components/Finance/ReportRow.vue";
import { failureReason } from "#core/shared/failure-reason";

interface OwnerResponse {
  fiscalYears: number[];
  groups: Array<{ fiscalYear: number; reports: ReportItem[] }>;
}
const EMPTY: OwnerResponse = { fiscalYears: [], groups: [] };

const { selectedOrgId } = await useSelectedOrg();
const { data, status, error, refresh } = await useAsyncData(
  () => `financials-${selectedOrgId.value}`,
  () => (selectedOrgId.value ? $fetch<OwnerResponse>("/api/org/financial-reports", { query: { orgId: selectedOrgId.value } }) : Promise.resolve(EMPTY)),
  { server: false, watch: [selectedOrgId], default: () => EMPTY }
);
const pending = computed(() => status.value === "idle" || status.value === "pending");

const year = ref("all");
const yearItems = computed(() => [{ value: "all", label: "All years" }, ...(data.value?.fiscalYears ?? []).map((y) => ({ value: String(y), label: `FY ${y}` }))]);
watch(yearItems, (items) => {
  if (!items.some((i) => i.value === year.value)) year.value = "all";
});
const groups = computed(() => (data.value?.groups ?? []).filter((g) => year.value === "all" || String(g.fiscalYear) === year.value));
const total = computed(() => (data.value?.groups ?? []).reduce((n, g) => n + g.reports.length, 0));
const errorOf = (e: any) => failureReason(e, "That didn't work.");
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Posted reports" description="Budgets, statements and audits your board has posted, by fiscal year." />

      <div v-if="pending && !total" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading financials" />
      </div>
      <div v-else-if="error" class="ios-card">
        <AppEmptyState icon="lucide:file-chart-column" title="Financials aren't available" :description="errorOf(error)" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try again</AppButton></template>
        </AppEmptyState>
      </div>
      <div v-else-if="!total" class="ios-card">
        <AppEmptyState icon="lucide:file-chart-column" title="Nothing posted yet" description="When your board posts a budget or a financial statement, it appears here." size="sm" />
      </div>

      <template v-else>
        <AppSegmentedControl v-if="yearItems.length > 2" v-model="year" :items="yearItems" label="Fiscal year" />
        <!-- A grouped inset list per fiscal year (docs/plan-ux-rollout.md W3.3), not a card holding a boxed list. -->
        <section v-for="g in groups" :key="g.fiscalYear" class="space-y-2" :aria-labelledby="`fy-${g.fiscalYear}`">
          <h2 :id="`fy-${g.fiscalYear}`" class="type-meta px-4">Fiscal year {{ g.fiscalYear }}</h2>
          <AppGroupedList as="ul" :data-year="g.fiscalYear">
            <ReportRow v-for="r in g.reports" :key="r.id" :report="r" />
          </AppGroupedList>
        </section>
      </template>
    </PageContainer>
  </div>
</template>
