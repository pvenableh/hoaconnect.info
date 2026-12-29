<!--
  Chart 2 · Where it went (plan §2, §4a): by category with a mark at the
  budget for the period, or by vendor (the ten paid most, then everyone else).
  The board also gets the "no category yet" line and the "No vendor yet" bar
  that opens Vendors to tidy. Tapping a row asks the page for its expenses.
-->
<script setup lang="ts">
import type { FinancesAnswer } from "#core/shared/reporting/finances";
import BarRows, { type BarRow } from "./BarRows.vue";
import { money } from "./money";

const props = defineProps<{ data: FinancesAnswer; view: "category" | "vendor"; picked: string | null; canTidy: boolean }>();
const emit = defineEmits<{ "update:view": ["category" | "vendor"]; select: [key: string] }>();
const { buildOrgPath } = useOrgNavigation();

const tabs = computed(() => [
  { value: "category", label: "By category" },
  ...(props.data.byVendor ? [{ value: "vendor", label: "By vendor" }] : []),
]);

const rows = computed<BarRow[]>(() => {
  if (props.view === "vendor") {
    return (props.data.byVendor ?? []).map((v) => ({
      key: v.key,
      label: v.name,
      value: v.total,
      inert: v.kind === "everyone_else" || v.kind === "fees" || v.kind === "totals_only",
      // The board's untidied bar opens the tidy list (an admin's page); a board seat just lists the expenses.
      to: v.kind === "no_vendor" && props.canTidy ? buildOrgPath("/admin/settings/property-management") : undefined,
    }));
  }
  return props.data.byCategory.map((c) => ({ key: c.category, label: c.label, value: c.total, mark: c.budget }));
});
const hasMarks = computed(() => props.view === "category" && props.data.byCategory.some((c) => c.budget != null));
const noVendor = computed(() => props.view === "vendor" && props.data.byVendor?.some((v) => v.kind === "no_vendor"));
</script>

<template>
  <section class="ios-card p-4 space-y-3" aria-labelledby="fin-where">
    <div class="flex items-center justify-between gap-3 flex-wrap">
      <h2 id="fin-where" class="type-card">Where it went</h2>
      <AppTabLine v-if="tabs.length > 1" :items="tabs" :model-value="view" label="Group by" @update:model-value="(v: string) => emit('update:view', v as 'category' | 'vendor')" />
    </div>
    <p v-if="!rows.length || !data.moneyOut" class="type-meta">No spending was paid in this period.</p>
    <BarRows v-else :rows="rows" :selected="picked" :label="view === 'vendor' ? 'Spending by vendor' : 'Spending by category'" @select="emit('select', $event)" />
    <p v-if="hasMarks" class="type-meta">The mark on a bar is the budget for the period{{ data.budget?.draft ? " (a draft)" : "" }}.</p>
    <p v-if="noVendor" class="type-meta">
      Expenses with no vendor from the directory are one line in this list.
      <NuxtLink v-if="canTidy" :to="buildOrgPath('/admin/settings/property-management')" class="underline">Tidy vendors</NuxtLink>
    </p>
    <p v-if="data.atBankNoCategory?.count" class="type-meta" data-testid="finances-no-category">
      {{ data.atBankNoCategory.count }} {{ data.atBankNoCategory.count === 1 ? "payment" : "payments" }} at the bank in this period
      ({{ money(data.atBankNoCategory.total) }}) {{ data.atBankNoCategory.count === 1 ? "has" : "have" }} no category yet.
      <NuxtLink :to="buildOrgPath('/admin/bank')" class="underline">Open the bank feed</NuxtLink>
    </p>
  </section>
</template>
