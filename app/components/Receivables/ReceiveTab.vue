<!--
  ReceiveTab — the Receive tab (docs/spec-receivables.md §6): the open
  deposit's payments with a running total, and Close deposit with the bank's
  total. Where the community has no deposits yet (the 409 before the schema is
  applied) it says so calmly and shows the latest payments instead, so
  recording still works. Opening, closing and recording are the recorder's
  (`canRecord`); the server checks again.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsMoney, depositsUnavailable, errorOf, fdate, paidWith, type DepositRow, type PaymentRow } from "./receivables";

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
const pending = computed(() => status.value === "idle" || status.value === "pending");
const view = computed(() => data.value ?? EMPTY);
const deposit = computed(() => view.value.deposits[0] ?? null);
const total = computed(() => Math.round((deposit.value?.total ?? 0) * 100));

const opening = ref(false);
async function openDeposit() {
  if (opening.value) return;
  opening.value = true;
  try {
    await $fetch("/api/org/receivables/deposits", { method: "POST", body: { orgId: props.orgId } });
    toast.success("Deposit opened");
    await refresh();
    emit("changed");
  } catch (e) {
    toast.error(errorOf(e));
  } finally {
    opening.value = false;
  }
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
      <section v-if="view.off" class="ios-card p-4 sm:p-6 space-y-2" aria-labelledby="rc-off-title" data-testid="deposits-off">
        <h2 id="rc-off-title" class="type-card t-text">Deposits</h2>
        <p class="text-sm t-text-muted">
          Grouping cheques into a bank deposit is not set up in this community yet. Payments you record are saved and show here and under Payments.
        </p>
      </section>

      <section v-else class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="rc-deposit-title" data-testid="open-deposit">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="space-y-0.5">
            <h2 id="rc-deposit-title" class="type-card t-text">{{ deposit ? "Open deposit" : "No open deposit" }}</h2>
            <p v-if="deposit" class="text-sm t-text-muted tabular-nums">
              {{ deposit.count }} {{ deposit.count === 1 ? "payment" : "payments" }} · {{ centsMoney(total) }}<template v-if="deposit.reference"> · Slip {{ deposit.reference }}</template>
            </p>
            <p v-else class="text-sm t-text-muted">Open one to group the cheques you take to the bank together.</p>
          </div>
          <div v-if="canRecord" class="flex gap-2">
            <AppButton v-if="deposit" variant="outline" size="sm" class="rounded-full" :disabled="!deposit.count" data-testid="close-deposit" @click="emit('close', deposit)">
              <Icon name="lucide:landmark" class="w-4 h-4 mr-1.5" /> Close Deposit
            </AppButton>
            <AppButton v-else variant="outline" size="sm" class="rounded-full" :disabled="opening" data-testid="open-deposit-btn" @click="openDeposit">
              <Icon v-if="opening" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
              <Icon v-else name="lucide:plus" class="w-4 h-4 mr-1.5" /> Open a Deposit
            </AppButton>
          </div>
        </div>
        <ul v-if="running.length" class="divide-y rounded-xl border" data-testid="deposit-payments">
          <li v-for="r in running" :key="r.p.id" class="flex items-center gap-3 p-3">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium t-text">{{ r.p.memberName || "Household" }}</p>
              <p class="text-xs t-text-muted">{{ paidWith(r.p) }} · received {{ fdate(r.p.receivedOn) }}</p>
            </div>
            <div class="text-right tabular-nums">
              <p class="text-sm t-text">{{ centsMoney(Math.round(r.p.amount * 100)) }}</p>
              <p class="text-xs t-text-muted">{{ centsMoney(r.total) }} so far</p>
            </div>
          </li>
        </ul>
        <p v-else-if="deposit" class="text-sm t-text-muted">Nothing in this deposit yet. Record a payment and it lands here.</p>
      </section>

      <section v-if="view.recent.length" class="ios-card p-4 sm:p-6 space-y-3" aria-labelledby="rc-recent-title" data-testid="recent-payments">
        <h2 id="rc-recent-title" class="type-card t-text">Latest payments</h2>
        <ul class="divide-y rounded-xl border">
          <li v-for="p in view.recent" :key="p.id" class="flex items-center gap-3 p-3">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium t-text">{{ p.memberName || "Household" }}</p>
              <p class="text-xs t-text-muted">{{ paidWith(p) }} · {{ fdate(p.receivedOn) }}</p>
            </div>
            <p class="text-sm tabular-nums t-text">{{ centsMoney(Math.round(p.amount * 100)) }}</p>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
