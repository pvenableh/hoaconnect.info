<!--
  BankOwnerBalances — what an owner sees of the bank (docs/spec-bank-accounts.md
  Q2, Decided 2): the balance of each owner-visible account, with its 30-day
  trend. Never the feed, the mapping or a connection. It sits under the
  "Community funds" cards and draws nothing when there is nothing to show:
  the feed off, below Track, no account shared, or any failure.
-->
<script setup lang="ts">
import { accountLabel, fdate, type AccountsAnswer, type OwnerBankAccount } from "./bank";

const props = defineProps<{ orgId: string }>();

const { data } = await useAsyncData<OwnerBankAccount[]>(
  () => `owner-bank-${props.orgId}`,
  async () => {
    try {
      const r = await $fetch<AccountsAnswer>("/api/org/bank/accounts", { query: { orgId: props.orgId } });
      return r.view === "owner" ? (r.accounts as OwnerBankAccount[]).filter((a) => a.balance_current != null) : [];
    } catch {
      return [];
    }
  },
  { server: false, watch: [() => props.orgId], default: () => [] as OwnerBankAccount[] },
);

function points(a: OwnerBankAccount): string {
  const t = a.trend ?? [];
  if (t.length < 2) return "";
  const lo = Math.min(...t.map((p) => p.balance));
  const span = Math.max(...t.map((p) => p.balance)) - lo || 1;
  return t.map((p, i) => `${((i / (t.length - 1)) * 100).toFixed(1)},${(22 - ((p.balance - lo) / span) * 20).toFixed(1)}`).join(" ");
}
</script>

<template>
  <div v-if="data?.length" class="space-y-2" data-testid="owner-bank-balances">
    <h3 class="text-sm font-medium t-text">In the bank</h3>
    <ul class="grid gap-3 sm:grid-cols-2">
      <li v-for="a in data" :key="a.id" class="ios-card p-4 space-y-1" :data-bank-account="a.id">
        <div class="flex items-start justify-between gap-3">
          <p class="text-sm font-medium t-text min-w-0 truncate">{{ accountLabel(a) }}</p>
          <p class="text-lg font-semibold tabular-nums t-text shrink-0"><BankBalanceAmount :amount="a.balance_current" /></p>
        </div>
        <p v-if="a.balance_at" class="text-xs t-text-muted">As of {{ fdate(a.balance_at) }}</p>
        <svg v-if="points(a)" viewBox="0 0 100 24" class="h-6 w-full t-text-muted" preserveAspectRatio="none" role="img" :aria-label="`30-day balance trend for ${accountLabel(a)}`">
          <polyline :points="points(a)" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" />
        </svg>
      </li>
    </ul>
  </div>
</template>
