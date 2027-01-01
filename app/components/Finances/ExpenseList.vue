<!--
  A tapped category or vendor: what was paid in the period (date, title,
  amount; the board also sees the vendor). Read-only.
-->
<script setup lang="ts">
import type { FinancesLine } from "#core/shared/reporting/finances";
import { formatDay } from "#core/shared/ledger/entries";
import { monthName } from "#core/shared/bank/past-summary";
import { money } from "./money";

defineProps<{ title: string; lines: FinancesLine[] | null; showVendor: boolean; board: boolean; /** A tapped vendor: the link to its page. */ vendorId?: string | null; error?: string | null; totalsOnly?: boolean; /** What was paid ahead in this category. */ notes?: string[] }>();
const emit = defineEmits<{ close: []; retry: [] }>();
const { buildOrgPath } = useOrgNavigation();
</script>

<template>
  <section class="ios-card p-4 space-y-2" aria-live="polite" data-testid="finances-lines">
    <div class="flex items-center justify-between gap-3">
      <h3 class="type-card">{{ title }}</h3>
      <AppButton variant="link" size="sm" @click="emit('close')">Close</AppButton>
    </div>
    <p v-if="error" role="alert" class="type-meta">{{ error }} <AppButton variant="link" size="sm" @click="emit('retry')">Try again</AppButton></p>
    <div v-else-if="!lines" class="river-skeleton h-16 w-full" />
    <p v-else-if="totalsOnly" class="type-meta">Only the total is shown here.</p>
    <p v-else-if="!lines.length" class="type-meta">Nothing paid in this period.</p>
    <ul v-else class="divide-y divide-[var(--theme-divider)]">
      <li v-for="(l, i) in lines" :key="i" class="flex items-baseline justify-between gap-3 py-2">
        <span class="min-w-0">
          <span class="type-body block truncate">{{ l.title }}</span>
          <span v-if="!l.totalOf" class="type-meta">{{ l.payments != null ? monthName(l.date.slice(0, 7)) : formatDay(l.date) }}<template v-if="showVendor && l.vendor"> · {{ l.vendor }}</template></span>
        </span>
        <span class="type-body tabular-nums shrink-0">{{ money(l.amount) }}</span>
      </li>
    </ul>
    <p v-for="n in notes" :key="n" class="type-meta" data-testid="finances-prepaid">{{ n }}</p>
    <NuxtLink v-if="vendorId" :to="buildOrgPath(`/finances/vendors/${vendorId}`)" class="type-meta underline mr-4" data-testid="finances-vendor-page">See every year</NuxtLink>
    <NuxtLink v-if="board && !totalsOnly" :to="buildOrgPath('/admin/expenses')" class="type-meta underline">Open Expenses</NuxtLink>
  </section>
</template>
