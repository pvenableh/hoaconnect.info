<!--
  BankDepositSeen — one line under a closed deposit (docs/spec-bank-accounts.md
  §6): "Seen at the bank Operating checking ••0001 on Dec 6", or the feed row
  that looks like it with a Match button. Nothing at all when the feed has
  nothing to say. It never names a household: the bank row is the account, the
  day and the amount.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf, fdate, money, type DepositProposal } from "./bank";

const props = defineProps<{
  orgId: string;
  depositId: string;
  seen: { accountName: string | null; date: string | null } | null;
  candidate: DepositProposal | null;
  canMatch: boolean;
  /** Rereads the list this row sits in; Match keeps saving until it lands. */
  reread: () => Promise<unknown>;
}>();

const saving = useSaving();
async function match() {
  const candidate = props.candidate;
  if (!candidate) return;
  await saving.run(async () => {
    try {
      await $fetch("/api/org/bank/matches/deposit", { method: "POST", body: { orgId: props.orgId, transactionId: candidate.transaction.id, depositId: props.depositId } });
      toast.success("Deposit matched");
      await props.reread();
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
</script>

<template>
  <p v-if="seen" class="flex items-center gap-1.5 text-xs text-success" data-testid="deposit-seen">
    <Icon name="lucide:circle-check" class="w-3.5 h-3.5" aria-hidden="true" />
    Seen at the bank<template v-if="seen.accountName"> {{ seen.accountName }}</template><template v-if="seen.date"> on {{ fdate(seen.date) }}</template>
  </p>
  <p v-else-if="candidate" class="flex flex-wrap items-center gap-2 text-xs t-text-muted" data-testid="deposit-candidate">
    <span class="tabular-nums">Looks like {{ money(candidate.transaction.amount) }} on {{ candidate.transaction.accountName }} {{ fdate(candidate.transaction.date) }}</span>
    <AppButton v-if="canMatch" size="sm" variant="outline" :saving="saving.is()" @click="match">Match</AppButton>
  </p>
</template>
