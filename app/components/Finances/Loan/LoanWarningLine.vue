<!--
  LoanWarningLine — the worst loan warning as one line on Finances
  (docs/plan-loan-tracking.md §7), for the board. It opens the loan. Owners
  never ask: the route refuses them, and a refusal shows nothing.
-->
<script setup lang="ts">
import { worstWarning } from "#core/shared/loans/warnings";
import type { LoanList } from "#core/server/utils/loans";

const props = defineProps<{ orgId: string }>();
const { buildOrgPath } = useOrgNavigation();
const { data } = await useAsyncData(
  () => `loan-warning-${props.orgId}`,
  () => $fetch<LoanList>("/api/org/loans", { query: { orgId: props.orgId } }).catch(() => null),
  { server: false, watch: [() => props.orgId] },
);
const worst = computed(() => worstWarning<LoanList["loans"][number]>(data.value?.loans ?? []));
</script>

<template>
  <div v-if="worst">
    <NuxtLink :to="buildOrgPath(`/finances/loans/${worst.loan.id}`)" class="ios-card w-full p-3 flex items-center gap-3" data-testid="loan-warning-line">
      <Icon name="lucide:circle-alert" class="w-5 h-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
      <span class="flex-1 type-body">{{ worst.loan.title }}: {{ worst.warning.words }}</span>
      <Icon name="lucide:chevron-right" class="w-4 h-4 t-text-muted" aria-hidden="true" />
    </NuxtLink>
  </div>
</template>
