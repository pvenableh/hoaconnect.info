<!--
  ReceiveTab — the Receive tab (docs/spec-receivables.md §6): the open
  deposit's payments with a running total, and Close deposit with the bank's
  total. Where the community has no deposits yet (the 409 before the schema is
  applied) it says so calmly and shows the latest payments instead, so
  recording still works. Opening, closing and recording are the recorder's
  (`canRecord`); the server checks again.

  Phone-first (docs/plan-ux-rollout.md W10.3): the tab leads with Record a
  Check (the Record a payment sheet, whose Record Payment is the confirm), then
  the open deposit as one facts line, Close Deposit (its sheet asks the bank's
  total) and its payments as grouped rows. The desk keeps the header's Record
  payment and gains nothing new.

  Whose payment each open deposit at the bank could be (BankPayerSuggestions,
  docs/spec-payment-options.md §6.4) sits under it for the recorder; it shows
  nothing without a bank feed.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsMoney, depositsUnavailable, errorOf, fdate, paidWith, payerName, type DepositRow, type PaymentRow } from "./receivables";

const props = defineProps<{ orgId: string; canRecord: boolean; version: number }>();
const emit = defineEmits<{ record: []; close: [deposit: DepositRow]; changed: [] }>();

interface Loaded {
  deposits: DepositRow[];
  payments: PaymentRow[];
  recent: PaymentRow[];
  off: boolean;
}
const EMPTY: Loaded = { deposits: [], payments: [], recent: [], off: false };

const { data, status, error, refresh } = useAsyncData<Loaded>(
  () => `receivables-receive-${props.orgId}`,
  async () => {
    let deposits: DepositRow[] = [];
    let off = false;
    try {
      deposits = (await $fetch<{ deposits: DepositRow[] }>("/api/org/receivables/deposits", { query: { orgId: props.orgId, status: "open" } })).deposits;
    } catch (e) {
      if (!depositsUnavailable(e)) throw e;
      off = true;
    }
    const first = deposits[0];
    const [payments, recent] = await Promise.all([
      first ? $fetch<{ payments: PaymentRow[] }>("/api/org/receivables/payments", { query: { orgId: props.orgId, depositId: first.id } }).then((r) => r.payments) : Promise.resolve([] as PaymentRow[]),
      !first ? $fetch<{ payments: PaymentRow[] }>("/api/org/receivables/payments", { query: { orgId: props.orgId, limit: 6 } }).then((r) => r.payments) : Promise.resolve([] as PaymentRow[]),
    ]);
    return { deposits, payments, recent, off };
  },
  { server: false, watch: [() => props.orgId, () => props.version], default: () => EMPTY },
);
// Only the first read: the tab stays up through a reread.
const pending = useFirstLoad(
  computed(() => status.value === "idle" || status.value === "pending"),
  () => props.orgId,
);
const view = computed(() => data.value ?? EMPTY);
const deposit = computed(() => view.value.deposits[0] ?? null);
const total = computed(() => Math.round((deposit.value?.total ?? 0) * 100));

const saving = useSaving();
async function openDeposit() {
  await saving.run(async () => {
    try {
      await $fetch("/api/org/receivables/deposits", { method: "POST", body: { orgId: props.orgId } });
      toast.success("Deposit opened");
      await refresh();
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}

/** A running total down the list, oldest first, as the slip would add up. */
const running = computed(() => {
  let t = 0;
  return [...view.value.payments].reverse().map((p) => ({ p, total: (t += Math.round(p.amount * 100)) })).reverse();
});
</script>

<template>
  <div class="space-y-4" data-testid="receive-panel">
    <div v-if="pending" class="py-12 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading deposit" /></div>

    <div v-else-if="error" class="ios-card">
      <AppEmptyState icon="lucide:hand-coins" title="Receivables aren't available" :description="errorOf(error)" size="sm">
        <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
      </AppEmptyState>
    </div>

    <template v-else>
      <!-- A phone's job here: a check arrived. The desk has the header's Record payment. -->
      <AppButton v-if="canRecord" class="w-full md:hidden" data-testid="record-check" @click="emit('record')">
        <Icon name="lucide:banknote" class="w-4 h-4 mr-1.5" /> Record a check
      </AppButton>

      <BankPayerSuggestions v-if="canRecord" :org-id="orgId" :version="version" @changed="refresh(); emit('changed')" />

      <section v-if="view.off" class="ios-card p-4 sm:p-6 space-y-2" aria-labelledby="rc-off-title" data-testid="deposits-off">
        <h2 id="rc-off-title" class="type-card t-text">Deposits</h2>
        <p class="text-sm t-text-muted">
          Grouping checks into a bank deposit is not set up in this community yet. Payments you record are saved and show here and under Payments.
        </p>
      </section>

      <section v-if="!view.off" class="space-y-3" aria-labelledby="rc-deposit-title" data-testid="open-deposit">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="space-y-0.5">
            <h2 id="rc-deposit-title" class="type-card t-text">{{ deposit ? "Open deposit" : "No open deposit" }}</h2>
            <p v-if="deposit" class="text-sm t-text-muted tabular-nums">
              {{ deposit.count }} {{ deposit.count === 1 ? "payment" : "payments" }} · {{ centsMoney(total) }}<template v-if="deposit.reference"> · Slip {{ deposit.reference }}</template>
            </p>
            <p v-else-if="canRecord" class="text-sm t-text-muted">Open one to group the checks you take to the bank together.</p>
          </div>
          <div v-if="canRecord" class="flex gap-2">
            <AppButton v-if="deposit" variant="outline" size="sm" class="rounded-md" :disabled="!deposit.count" data-testid="close-deposit" @click="emit('close', deposit)">
              <Icon name="lucide:landmark" class="w-4 h-4 mr-1.5" /> Close Deposit
            </AppButton>
            <AppButton v-else variant="outline" size="sm" class="rounded-md" :saving="saving.is()" saving-label="Opening…" data-testid="open-deposit-btn" @click="openDeposit">
              <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Open a Deposit
            </AppButton>
          </div>
        </div>
        <AppGroupedList v-if="running.length" as="ul" aria-label="Payments in this deposit" data-testid="deposit-payments">
          <li v-for="r in running" :key="r.p.id">
            <AppGroupedRow
              :title="payerName(r.p)"
              :meta="`${paidWith(r.p)} · received ${fdate(r.p.receivedOn)} · ${centsMoney(r.total)} so far`"
              :trailing="centsMoney(Math.round(r.p.amount * 100))"
            />
          </li>
        </AppGroupedList>
        <p v-else-if="deposit" class="text-sm t-text-muted">Nothing in this deposit yet. Record a payment and it lands here.</p>
      </section>

      <section v-if="view.recent.length" class="space-y-3" aria-labelledby="rc-recent-title" data-testid="recent-payments">
        <h2 id="rc-recent-title" class="type-card t-text">Latest payments</h2>
        <AppGroupedList as="ul" aria-label="Latest payments">
          <li v-for="p in view.recent" :key="p.id">
            <AppGroupedRow :title="payerName(p)" :meta="`${paidWith(p)} · ${fdate(p.receivedOn)}`" :trailing="centsMoney(Math.round(p.amount * 100))" />
          </li>
        </AppGroupedList>
      </section>
    </template>
  </div>
</template>
