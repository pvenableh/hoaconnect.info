<script setup lang="ts">
/** One loan's figures (docs/plan-loan-tracking.md §6.1), for the loan's page and Finances. The page around it decides what else shows. */
import type { LoanCardData } from "#core/server/utils/finance-loans";
import { cents, checkLine, loanLine } from "./words";

const props = defineProps<{ loan: LoanCardData }>();
const share = computed(() => (props.loan.borrowed > 0 ? Math.min(100, (props.loan.repaid / props.loan.borrowed) * 100) : 0));
</script>

<template>
  <section class="rounded-lg border p-4 space-y-2" data-testid="loan-card">
    <h2 class="type-card">{{ loan.title }}</h2>
    <p v-if="loan.purpose" class="type-meta">{{ loan.purpose }}</p>
    <p v-if="loan.lender" class="type-meta">{{ loan.lender.name }}</p>
    <p class="text-2xl font-semibold" data-testid="loan-owed">{{ loan.owed == null ? "Owed: not known yet" : `${cents(loan.owed)} owed` }}</p>
    <template v-if="loan.borrowed > 0">
      <div class="h-1.5 rounded-full bg-muted" aria-hidden="true"><div class="h-full rounded-full bg-[var(--theme-accent-mark)]" :style="{ width: `${share}%` }" /></div>
      <p class="type-meta">{{ cents(loan.repaid) }} repaid of {{ cents(loan.borrowed) }} borrowed</p>
    </template>
    <p v-if="loanLine(loan)" class="text-sm">{{ loanLine(loan) }}</p>
    <p class="text-sm">{{ loan.interestThisYear == null ? "Interest paid this year is not shared yet." : `${loan.interestLabel ?? "Interest paid this year"}: ${cents(loan.interestThisYear)}` }}</p>
    <p v-if="loan.problems.includes('repaid_more_than_owed')" class="text-sm text-destructive">More has been repaid than was owed. Check the entries.</p>
    <p v-if="loan.problems.includes('drawn_over_limit')" class="text-sm text-destructive">More has been drawn than the limit.</p>
    <p v-if="checkLine(loan)" class="text-sm" :class="{ 'text-destructive': loan.check?.state === 'differs' }" data-testid="loan-check">{{ checkLine(loan) }}</p>
    <slot />
  </section>
</template>
