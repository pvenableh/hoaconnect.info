<!--
  FundsTransfersScreen — Money › Transfers (docs/plan-payment-options.md §3.4),
  for the treasurer, a manager with the billing grant and the board: money sitting in
  another fund's account (one line each, one button), loans between funds, and
  the transfers themselves. Keep it a list, a sheet and an approval; no
  reconciliation workspace. HOA Connect never moves bank money.
-->
<script setup lang="ts">
import FundTransfers from "~/components/Funds/FundTransfers.vue";
import { failureReason } from "#core/shared/failure-reason";

defineProps<{ backTo: string; backLabel: string }>();
const { selectedOrgId } = await useSelectedOrg();

interface Line {
  from: string;
  to: string;
  fromName: string;
  toName: string;
  fromAccount: string | null;
  toAccount: string | null;
  amountCents: number;
  coveredCents: number;
  uncoveredCents: number;
}
interface Loan {
  id: string;
  lender: string;
  borrower: string;
  lenderName: string;
  borrowerName: string;
  reason: string;
  amountCents: number;
  outstandingCents: number;
  pendingCents: number;
  repayBy: string | null;
  overdue: boolean;
}
interface Answer {
  lines: Line[];
  loans: Loan[];
  loansOn: boolean;
  funds: Array<{ id: string; name: string; kind: string; status: string }>;
  floor?: { accountCents: number; reserveCents: number; account: string | null } | null;
  canMove: boolean;
  demo: boolean;
}
const none = (): Answer => ({ lines: [], loans: [], loansOn: false, funds: [], canMove: false, demo: false });

const { data, status, error, refresh } = await useAsyncData(
  () => `funds-between-${selectedOrgId.value}`,
  () => (selectedOrgId.value ? $fetch<Answer>("/api/org/funds/between", { query: { orgId: selectedOrgId.value } }) : Promise.resolve(none())),
  { server: false, watch: [selectedOrgId], default: none }
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const openLoans = computed(() => (data.value?.loans ?? []).filter((l) => l.outstandingCents > 0));

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const fdate = (d?: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

const transfers = ref<InstanceType<typeof FundTransfers> | null>(null);
const move = (l: Line) =>
  transfers.value?.startPropose({
    from: l.from,
    to: l.to,
    amount: l.uncoveredCents / 100,
    kind: "bank_move",
    reason: `${l.toName}'s money, held in the ${l.fromName} account`,
  });
const repay = (l: Loan) =>
  transfers.value?.startPropose({
    from: l.borrower,
    to: l.lender,
    amount: (l.outstandingCents - l.pendingCents) / 100,
    repays: l.id,
    reason: `Repaying the loan from ${l.lenderName}`,
  });
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :back-to="backTo"
        :back-label="backLabel"
        title="Transfers"
        description="Money that sits in another fund's bank account, and loans between funds. You move the money at your bank; HOA Connect records it."
      >
        <template #actions>
          <GuidePanel screen="transfers" />
        </template>
      </AppPageHeader>

      <div v-if="pending && !data.funds.length" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading transfers" /></div>
      <div v-else-if="error" class="ios-card">
        <AppEmptyState icon="lucide:arrow-left-right" title="Transfers aren't available" :description="failureReason(error, 'That didn\'t work.')" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
        </AppEmptyState>
      </div>
      <template v-else-if="selectedOrgId">
        <p v-if="data.floor" role="alert" class="ios-card p-4 text-sm text-warning" data-testid="shared-floor">
          {{ data.floor.account }} holds {{ money(data.floor.accountCents) }}, less than the {{ money(data.floor.reserveCents) }} of reserve money kept in it.
        </p>
        <section class="ios-card p-4 sm:p-6 space-y-3" aria-labelledby="wrong-title" data-testid="wrong-account">
          <h2 id="wrong-title" class="type-card t-text">Money in the Wrong Account</h2>
          <p v-if="!data.lines.length" class="text-sm t-text-muted">Each account holds its own fund's money.</p>
          <ul v-else class="divide-y rounded-xl border">
            <li v-for="l in data.lines" :key="`${l.from}-${l.to}`" class="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3" :data-line="`${l.from}-${l.to}`">
              <div class="min-w-0 space-y-0.5">
                <p class="t-text">{{ l.fromName }} holds <strong class="tabular-nums">{{ money(l.amountCents) }}</strong> that belongs to {{ l.toName }}.</p>
                <p v-if="l.fromAccount && l.toAccount" class="text-xs t-text-muted">{{ l.fromAccount }} to {{ l.toAccount }}</p>
                <p v-if="l.coveredCents > 0" class="text-xs t-text-muted" data-testid="covered">{{ money(l.coveredCents) }} already in a transfer below.</p>
              </div>
              <AppButton v-if="data.canMove && l.uncoveredCents > 0" size="sm" variant="outline" data-testid="move-line" @click="move(l)">Propose Transfer</AppButton>
            </li>
          </ul>
        </section>

        <section v-if="data.loansOn && openLoans.length" class="ios-card p-4 sm:p-6 space-y-3" aria-labelledby="loans-title" data-testid="fund-loans">
          <h2 id="loans-title" class="type-card t-text">Loans Between Funds</h2>
          <ul class="divide-y rounded-xl border">
            <li v-for="l in openLoans" :key="l.id" class="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3" :data-loan="l.id">
              <div class="min-w-0 space-y-0.5">
                <p class="t-text">{{ l.borrowerName }} owes {{ l.lenderName }} <strong class="tabular-nums">{{ money(l.outstandingCents) }}</strong>.</p>
                <p class="text-sm t-text-muted">{{ l.reason }}</p>
                <p class="text-xs" :class="l.overdue ? 'text-destructive' : 't-text-muted'">
                  <template v-if="l.overdue">Overdue. </template>Repay by {{ fdate(l.repayBy) }}<template v-if="l.pendingCents > 0"> · {{ money(l.pendingCents) }} repayment waiting</template>
                </p>
              </div>
              <AppButton v-if="data.canMove && l.outstandingCents > l.pendingCents" size="sm" variant="outline" data-testid="repay-loan" @click="repay(l)">Propose Repayment</AppButton>
            </li>
          </ul>
        </section>

        <FundTransfers ref="transfers" :org-id="selectedOrgId" :funds="data.funds" :can-move="data.canMove" :loans-on="data.loansOn" @changed="refresh()" />
      </template>
    </PageContainer>
  </div>
</template>
