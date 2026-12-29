<script setup lang="ts">
/**
 * One vendor (docs/plan-finance-dashboard.md §4b): every expense recorded to
 * it, newest first, with what was paid each year. Under /finances, so the page
 * opens for whoever opens Finances; GET /api/org/vendors/[id]/expenses decides
 * what each viewer gets, and refuses an owner while vendors are not shown.
 * Reached from the two vendor directories (`?from=`) and Finances › By vendor.
 */
import type { VendorPageYear } from "#core/shared/finance/vendor-page";
import { EXPENSE_STATUSES } from "#core/app/composables/useExpenses";
import { formatDay } from "#core/shared/ledger/entries";
import { monthName } from "#core/shared/finance/month-totals";
import { failureReason } from "#core/shared/failure-reason";
import { money } from "~/components/Finances/money";

definePageMeta({ middleware: ["nav-gate", "subscription"], layout: "auth" });

const route = useRoute();
const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const vendorId = computed(() => String(route.params.id));

const { data, status, error, refresh } = await useAsyncData(
  () => `vendor-expenses-${selectedOrgId.value}-${vendorId.value}`,
  () =>
    selectedOrgId.value
      ? $fetch<{ viewer: "board" | "owner"; name: string; years: VendorPageYear[]; beforeOpening?: number; typedMonths?: string[] }>(`/api/org/vendors/${vendorId.value}/expenses`, { query: { orgId: selectedOrgId.value } })
      : Promise.resolve(null),
  { server: false, watch: [selectedOrgId, vendorId] },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");

const BACK: Record<string, { to: string; label: string }> = {
  directory: { to: "/vendors", label: "Vendors" },
  admin: { to: "/admin/vendors", label: "Vendors & management" },
};
const typedNote = computed(() => {
  const names = (data.value?.typedMonths ?? []).map(monthName);
  if (!names.length) return null;
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return `Finances is showing typed figures for ${list}, so ${names.length > 1 ? "those months'" : "that month's"} expenses are not in it.`;
});
const back = computed(() => BACK[String(route.query.from ?? "")] ?? { to: "/finances", label: "Finances" });

const STATUS_LABEL: Record<string, string> = Object.fromEntries(EXPENSE_STATUSES.map((s) => [s.value, s.label]));
const STATUS_TONE: Record<string, "neutral" | "good" | "warn" | "bad" | "info"> = { submitted: "info", approved: "info", rejected: "bad", paid: "good" };
const NuxtLink = resolveComponent("NuxtLink");
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader :title="data?.name ?? 'Vendor'" description="What was paid, year by year." :back-to="buildOrgPath(back.to)" :back-label="back.label" />

      <div v-if="pending && !data" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading this vendor's expenses" />
      </div>
      <div v-else-if="!data" class="ios-card">
        <AppEmptyState icon="lucide:store" title="This vendor can't be shown" :description="failureReason(error, 'Check your connection and try again.')" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try again</AppButton></template>
        </AppEmptyState>
      </div>
      <div v-else-if="!data.years.length" class="ios-card">
        <AppEmptyState icon="lucide:receipt" title="No expenses yet" description="An expense shows here once it names this vendor." size="sm" />
      </div>

      <section v-for="y in data?.years ?? []" v-else :key="y.label" class="space-y-2" :aria-label="y.label" data-testid="vendor-year">
        <div class="flex items-baseline justify-between gap-3 px-4">
          <h2 class="type-card">{{ y.label }}</h2>
          <p class="type-meta tabular-nums" data-testid="vendor-year-paid">Paid {{ money(y.paid) }}</p>
        </div>
        <AppGroupedList as="ul">
          <li v-for="(l, i) in y.lines" :key="l.expenseId ?? i">
            <component
              :is="l.expenseId ? NuxtLink : 'div'"
              :to="l.expenseId ? `${buildOrgPath('/admin/expenses')}?expense=${l.expenseId}` : undefined"
              class="flex items-baseline justify-between gap-3 px-4 py-3"
              :class="{ 'ios-press': l.expenseId }"
              data-testid="vendor-expense"
            >
              <span class="min-w-0">
                <span class="type-body block break-words">{{ l.title }}</span>
                <span class="type-meta block">{{ l.date ? `${formatDay(l.date)} · ` : "" }}{{ l.category }}</span>
                <span v-if="l.status" class="flex flex-wrap items-center gap-x-3">
                  <AppStatusDot :tone="STATUS_TONE[l.status] ?? 'neutral'" :label="STATUS_LABEL[l.status] ?? l.status" />
                  <span v-if="l.atBank" class="type-meta">Linked to a bank transaction</span>
                </span>
              </span>
              <span class="type-body tabular-nums shrink-0">{{ money(l.amount) }}</span>
            </component>
          </li>
        </AppGroupedList>
      </section>
      <p v-if="data?.beforeOpening" class="type-meta px-4" data-testid="vendor-before-opening">{{ money(data.beforeOpening) }} of this was paid before a fund's opening date. Finances leaves it out: it is in the opening balance.</p>
      <p v-if="typedNote" class="type-meta px-4" data-testid="vendor-typed-months">{{ typedNote }}</p>
    </PageContainer>
  </div>
</template>
