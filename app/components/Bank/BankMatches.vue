<!--
  BankMatches — what the feed's open rows could be (docs/spec-bank-accounts.md
  §4, §6, Q4, Q9). Proposals are computed on read; nothing is matched until a
  person confirms one:

    transfer pairs     Confirm. Between two funds it links the transfer already
                       recorded, or asks what the money was (K-1) and proposes
                       one the board approves (done on the bank's date); within
                       one fund it only pairs the rows.
    deposit candidates Match. A closed deposit found at the bank.
    expense candidates Link. A paid expense of the same amount.
    payers             Record. Whose payment an open deposit could be
                       (BankPayerSuggestions, spec-payment-options §6.4).

  A manager with `billing` sees deposit candidates only (the route shapes it).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { TransferKind } from "#core/shared/funds/bank-move";
import TransferKindChoice from "~/components/Funds/TransferKindChoice.vue";
import { bankOff, errorOf, fdate, money, reasonOf, type MatchesAnswer } from "./bank";

const props = defineProps<{ orgId: string; version: number }>();
const emit = defineEmits<{ changed: [] }>();

const { data, status, error, refresh } = await useAsyncData<MatchesAnswer | null>(
  () => `bank-matches-${props.orgId}`,
  async () => {
    try {
      return await $fetch<MatchesAnswer>("/api/org/bank/matches", { query: { orgId: props.orgId } });
    } catch (e) {
      if (bankOff(e)) return null;
      throw e;
    }
  },
  { server: false, watch: [() => props.orgId, () => props.version], default: () => null },
);
const pending = computed(() => !data.value && (status.value === "idle" || status.value === "pending"));
const viewer = computed(() => data.value?.viewer);
const transfers = computed(() => data.value?.transfers ?? []);
const deposits = computed(() => data.value?.deposits ?? []);
const expenses = computed(() => data.value?.expenses ?? []);
const payers = computed(() => data.value?.payers ?? []);
const total = computed(() => transfers.value.length + deposits.value.length + expenses.value.length + payers.value.length);
async function payerRecorded() {
  await refresh();
  emit("changed");
}

/** Payouts waiting on a person are matches too: no "nothing to match" over them. */
const payoutsWaiting = ref(0);

const saving = useSaving();
/** True when there is nothing left to answer: it worked, or the rows are matched already. */
function act(key: string, run: () => Promise<unknown>, done: string) {
  return saving.run(key, async () => {
    try {
      await run();
      toast.success(done);
      await refresh();
      emit("changed");
      return true;
    } catch (e) {
      const gone = reasonOf(e) === "already_matched";
      toast.error(gone ? "One of those rows was matched in the meantime." : errorOf(e));
      await refresh();
      return gone;
    }
  });
}

type Pair = MatchesAnswer["transfers"][number];
const confirmTransfer = (p: Pair, kind?: TransferKind) =>
  act(
    `t-${p.out.id}`,
    () => $fetch("/api/org/bank/matches/transfer", { method: "POST", body: { orgId: props.orgId, outId: p.out.id, inId: p.in.id, ...(kind ? { kind } : {}) } }),
    p.sameFund ? "Rows paired" : p.recorded ? "Matched to the recorded transfer" : "Transfer proposed for approval",
  );

// Nobody recorded it: the bank can't say what the money was, so whoever confirms does.
const asking = ref<Pair | null>(null);
const askOpen = computed({ get: () => !!asking.value, set: (v) => { if (!v) asking.value = null; } });
const answer = ref<TransferKind>("fund_move");
function startConfirm(p: Pair) {
  if (p.sameFund || p.recorded) return void confirmTransfer(p);
  answer.value = p.likelyKind ?? "fund_move";
  asking.value = p;
}
async function confirmAsked() {
  if (!asking.value) return;
  // A refusal keeps the sheet and the answer.
  if (await confirmTransfer(asking.value, answer.value)) asking.value = null;
}
const matchDeposit = (p: MatchesAnswer["deposits"][number]) =>
  act(
    `d-${p.transaction.id}`,
    () => $fetch("/api/org/bank/matches/deposit", { method: "POST", body: { orgId: props.orgId, transactionId: p.transaction.id, depositId: p.deposit.id } }),
    "Deposit matched",
  );
const linkExpense = (txId: string, expenseId: string) =>
  act(`e-${txId}-${expenseId}`, () => $fetch(`/api/org/bank/transactions/${encodeURIComponent(txId)}`, { method: "PATCH", body: { orgId: props.orgId, expense: expenseId } }), "Expense linked");
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="bank-matches-title" data-testid="bank-matches">
    <h2 id="bank-matches-title" class="type-card t-text">Matches</h2>
    <BankPayoutsToConfirm :org-id="orgId" @count="payoutsWaiting = $event" />
    <div v-if="pending" class="py-8 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading matches" /></div>
    <AppEmptyState v-else-if="error" icon="lucide:git-compare" title="Matches aren't available" :description="errorOf(error)" size="sm">
      <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
    </AppEmptyState>
    <AppEmptyState v-else-if="!total && !payoutsWaiting" icon="lucide:git-compare" title="Nothing to match" description="When the bank shows a transfer between your accounts, a deposit you closed, or a payment you recorded, it is offered here." size="sm" />

    <template v-else>
      <div v-if="transfers.length" class="space-y-2" data-testid="bank-transfer-proposals">
        <h3 class="text-sm font-medium t-text">Transfers between your accounts</h3>
        <ul class="divide-y rounded-xl border">
          <li v-for="p in transfers" :key="p.out.id" class="flex flex-wrap items-center gap-3 p-3" :data-pair="p.out.id">
            <div class="min-w-0 flex-1 space-y-0.5">
              <p class="text-sm font-medium t-text tabular-nums">{{ money(p.amount) }} from {{ p.out.accountName }} to {{ p.in.accountName }}</p>
              <p class="text-xs t-text-muted">
                {{ fdate(p.out.date) }}<template v-if="p.days"> and {{ fdate(p.in.date) }}</template>
                <template v-if="p.sameFund"> · Both hold {{ p.fromFund.name ?? "Operating" }}: the rows are only paired</template>
                <template v-else-if="p.recorded"> · Already recorded: the rows are matched to that transfer</template>
                <template v-else> · {{ p.fromFund.name ?? "Operating" }} to {{ p.toFund.name ?? "a fund" }}: the board approves it</template>
              </p>
            </div>
            <AppButton v-if="viewer?.canMatch" size="sm" variant="outline" :saving="saving.is(`t-${p.out.id}`)" :disabled="saving.active.value" @click="startConfirm(p)">Confirm</AppButton>
          </li>
        </ul>
      </div>

      <div v-if="deposits.length" class="space-y-2" data-testid="bank-deposit-proposals">
        <h3 class="text-sm font-medium t-text">Deposits found at the bank</h3>
        <ul class="divide-y rounded-xl border">
          <li v-for="p in deposits" :key="p.transaction.id" class="flex flex-wrap items-center gap-3 p-3" :data-deposit-row="p.transaction.id">
            <div class="min-w-0 flex-1 space-y-0.5">
              <p class="text-sm font-medium t-text tabular-nums">
                {{ p.deposit.reference ?? "Deposit" }} closed {{ fdate(p.deposit.depositDate) }} · {{ money(p.transaction.amount) }}
              </p>
              <p class="text-xs t-text-muted">Seen on {{ p.transaction.accountName }} {{ fdate(p.transaction.date) }}<template v-if="p.on === 'payments_total'"> · equals the payments' total, not the bank total</template></p>
            </div>
            <AppButton v-if="viewer?.canMatchDeposits" size="sm" variant="outline" :saving="saving.is(`d-${p.transaction.id}`)" :disabled="saving.active.value" @click="matchDeposit(p)">Match</AppButton>
          </li>
        </ul>
      </div>

      <BankPayerSuggestions :org-id="orgId" :version="version" :payers="payers" :viewer="viewer ?? null" @changed="payerRecorded" />

      <div v-if="expenses.length" class="space-y-2" data-testid="bank-expense-proposals">
        <h3 class="text-sm font-medium t-text">Payments that could be expenses</h3>
        <ul class="divide-y rounded-xl border">
          <li v-for="x in expenses" :key="x.transaction.id" class="space-y-2 p-3" :data-expense-row="x.transaction.id">
            <p class="text-sm font-medium t-text tabular-nums">{{ x.transaction.name ?? "Payment" }} · {{ money(Math.abs(x.transaction.amount ?? 0)) }} on {{ fdate(x.transaction.date) }}</p>
            <ul class="space-y-1">
              <li v-for="c in x.candidates" :key="c.id" class="flex flex-wrap items-center gap-3">
                <span class="min-w-0 flex-1 text-sm t-text-muted">{{ c.title ?? "Expense" }}<template v-if="c.vendor"> · {{ c.vendor }}</template><template v-if="c.date"> · {{ fdate(c.date) }}</template></span>
                <AppButton v-if="viewer?.canMatch" size="sm" variant="outline" :saving="saving.is(`e-${x.transaction.id}-${c.id}`)" :disabled="saving.active.value" @click="linkExpense(x.transaction.id, c.id)">Link</AppButton>
              </li>
            </ul>
          </li>
        </ul>
      </div>
    </template>

    <AppBottomSheet v-model:open="askOpen" title="Confirm the transfer" size="sm">
      <form v-if="asking" :ref="saving.root" class="space-y-4" data-testid="pair-kind-form" @submit.prevent="confirmAsked">
        <p class="text-sm t-text-muted">
          The bank shows {{ money(asking.amount) }} from {{ asking.out.accountName }} to {{ asking.in.accountName }}. The board approves it next.
        </p>
        <TransferKindChoice v-model="answer" :from="asking.fromFund.name ?? 'Operating'" :to="asking.toFund.name ?? 'the fund'" />
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="outline" @click="asking = null">Cancel</AppButton>
          <AppButton type="submit" :saving="saving.active.value">Confirm</AppButton>
        </div>
      </form>
    </AppBottomSheet>
  </section>
</template>
