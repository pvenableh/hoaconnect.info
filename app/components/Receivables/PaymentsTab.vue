<!--
  PaymentsTab — the Payments tab (docs/spec-receivables.md §6): offline and
  online payments, newest first, filtered by how they were paid, each with
  where the money went. Money nobody has named sits under the Needs a name
  chip, where a recorder assigns it (spec-payments-desk §18.1). An admin reverses an offline payment, named or not
  (Decided 4); a
  recorder edits its reference. The server decides both again.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { METHOD_LABELS, OFFLINE_METHODS, centsMoney, errorOf, fdate, paidWith, payerName, type PaymentRow } from "./receivables";
import type { RecordPrefill } from "./RecordPaymentSheet.vue";

const props = defineProps<{ orgId: string; canRecord: boolean; canReverse: boolean; version: number; startNeedsName?: boolean }>();
const needsName = ref(!!props.startNeedsName);
watch(() => props.startNeedsName, (v) => (needsName.value = !!v));
const assignOpen = ref(false);
const assignPrefill = ref<RecordPrefill | null>(null);
function assign(p: PaymentRow) {
  assignPrefill.value = {
    assign: { id: p.id },
    amount: p.amount,
    receivedOn: p.receivedOn ?? undefined,
    method: p.method === "online" ? "other" : p.method,
    reference: p.reference ?? "",
  };
  assignOpen.value = true;
}
// Refunds are an admin's, as reversals are (Q8); the server decides both again.
const refundId = ref<string | null>(null);
const refundOpen = ref(false);
const askRefund = (p: PaymentRow) => {
  refundId.value = p.id;
  refundOpen.value = true;
};
const emit = defineEmits<{ reverse: [payment: PaymentRow]; changed: [] }>();

const { prompt } = useConfirm();
const method = ref("");
const extra = ref<PaymentRow[]>([]);
const loadingMore = ref(false);
const PAGE = 25;
const listQuery = () => ({
  orgId: props.orgId,
  limit: PAGE,
  ...(needsName.value ? { needsName: "1" } : method.value ? { method: method.value } : {}),
});
let listed = "";
type Listed = { payments: PaymentRow[]; hasMore: boolean; needsName?: { count: number; amount: number } | null };

const { data, status, error, refresh } = useAsyncData(
  () => `receivables-payments-${props.orgId}-${needsName.value ? "needs-name" : method.value}`,
  () => {
    // A reread of the same list reads what Show More added too (200 at most), so a row's answer doesn't drop it.
    const list = JSON.stringify(listQuery());
    const shown = list === listed ? rows.value.length : 0;
    listed = list;
    return $fetch<Listed>("/api/org/receivables/payments", { query: { ...listQuery(), limit: Math.min(Math.max(PAGE, shown), 200) } });
  },
  { server: false, watch: [() => props.orgId, () => props.version, method, needsName], default: (): Listed => ({ payments: [], hasMore: false }) },
);
const unnamed = computed(() => data.value?.needsName ?? null);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const rows = computed(() => [...(data.value?.payments ?? []), ...extra.value]);
const hasMore = ref(false);
watch(
  data,
  (d) => {
    extra.value = [];
    hasMore.value = d?.hasMore === true;
  },
  { immediate: true },
);

async function more() {
  if (loadingMore.value) return;
  loadingMore.value = true;
  try {
    const res = await $fetch<Listed>("/api/org/receivables/payments", { query: { ...listQuery(), offset: rows.value.length } });
    extra.value = [...extra.value, ...res.payments];
    hasMore.value = res.hasMore;
  } catch (e) {
    toast.error(errorOf(e));
  } finally {
    loadingMore.value = false;
  }
}

async function editReference(p: PaymentRow) {
  const next = await prompt({
    title: "Edit the reference",
    label: "Check or confirmation number",
    defaultValue: p.reference ?? "",
    confirmLabel: "Save",
    save: async (text) => {
      if (text === (p.reference ?? "")) return;
      await $fetch(`/api/org/payments/${encodeURIComponent(p.id)}`, { method: "PATCH", body: { orgId: props.orgId, reference: text } });
    },
  });
  if (next == null || next === (p.reference ?? "")) return;
  toast.success("Reference saved");
  await refresh();
  emit("changed");
}

const methodOptions = [{ value: "", label: "All payments" }, { value: "online", label: METHOD_LABELS.online }, ...OFFLINE_METHODS.map((m) => ({ value: m, label: METHOD_LABELS[m] }))];
const where = (p: PaymentRow) => {
  const funds = new Set(p.allocations.filter((a) => a.kind === "payment" || a.kind === "credit").map((a) => a.fundName));
  const credit = p.allocations.filter((a) => a.kind === "credit").reduce((t, a) => t + a.amount, 0);
  return [funds.size > 1 ? [...funds].join(", ") : "", credit > 0 ? `${centsMoney(Math.round(credit * 100))} credit` : ""].filter(Boolean).join(" · ");
};
const canAct = (p: PaymentRow) => p.offline && p.status !== "refunded" && (props.canRecord || props.canReverse);
const onAssigned = () => {
  void refresh();
  emit("changed");
};
const canRefund = (p: PaymentRow) => !p.offline && p.method === "online" && p.status === "succeeded" && props.canReverse;
</script>

<template>
  <section class="space-y-4" aria-labelledby="rp-list-title" data-testid="payments-panel">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="rp-list-title" class="type-card t-text">Payments</h2>
      <div class="flex flex-wrap items-center gap-2">
        <AppButton
          v-if="needsName || unnamed"
          :variant="needsName ? 'default' : 'outline'"
          size="sm"
          :aria-pressed="needsName"
          data-testid="payments-needs-name"
          @click="needsName = !needsName"
        >
          Needs a name<template v-if="unnamed"> ({{ unnamed.count }})</template>
        </AppButton>
        <select v-if="!needsName" v-model="method" aria-label="Filter by how it was paid" class="px-3 py-1.5 border rounded-md bg-background text-sm" data-testid="payments-method">
          <option v-for="o in methodOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </div>
    </div>

    <div v-if="pending && !rows.length" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading payments" /></div>
    <AppEmptyState v-else-if="error" icon="lucide:hand-coins" title="Payments aren't available" :description="errorOf(error)" size="sm">
      <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
    </AppEmptyState>
    <p v-else-if="!rows.length && needsName" class="text-sm t-text-muted" data-testid="payments-all-named">Every payment has a name.</p>
    <AppEmptyState v-else-if="!rows.length" icon="lucide:hand-coins" title="No payments here yet" description="Payments recorded or paid online show up here." size="sm" />

    <!-- A phone list as at the desk: grouped rows, the amount right; actions in the row's ⋯, never on a swipe (W10.3). -->
    <AppGroupedList v-else as="ul" aria-label="Payments" data-testid="payments-list">
      <li v-for="p in rows" :key="p.id" class="flex items-start gap-3 px-4 py-3" :data-payment="p.id">
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="flex flex-wrap items-center gap-2 text-sm font-medium t-text">
            <span class="truncate">{{ payerName(p) }}</span>
            <span v-if="p.status === 'refunded'" class="rounded-md px-2 py-0.5 text-xs font-medium bg-destructive/15 text-destructive">{{ p.returned ? "Returned" : "Reversed" }}</span>
            <span v-if="p.deposit" class="rounded-md px-2 py-0.5 text-xs font-medium t-bg-subtle t-text-muted">{{ p.deposit.status === "closed" ? "Deposited" : "In a deposit" }}</span>
          </p>
          <p class="text-xs t-text-muted">{{ paidWith(p) }} · {{ fdate(p.receivedOn) }}</p>
          <AppButton v-if="p.unidentified && p.status !== 'refunded' && canRecord" variant="outline" size="sm" data-testid="payment-assign" @click="assign(p)">Assign</AppButton>
          <p v-if="where(p)" class="text-xs t-text-muted">{{ where(p) }}</p>
        </div>
        <p class="text-sm font-medium tabular-nums t-text">{{ centsMoney(Math.round(p.amount * 100)) }}</p>
        <DropdownMenu v-if="canAct(p) || canRefund(p)">
          <DropdownMenuTrigger as-child>
            <AppButton variant="ghost" size="icon-sm" :aria-label="`More actions for the payment from ${p.unidentified ? 'someone not named yet' : p.memberName || 'a household'}`"><Icon name="lucide:ellipsis" /></AppButton>
          </DropdownMenuTrigger>
          <AppDropdownMenuContent align="end">
            <DropdownMenuItem v-if="canRefund(p)" data-testid="payment-refund" @select="askRefund(p)"><Icon name="lucide:rotate-ccw" class="w-4 h-4 mr-2" /> Refund…</DropdownMenuItem>
            <DropdownMenuItem v-if="canRecord && canAct(p)" @select="editReference(p)"><Icon name="lucide:pencil" class="w-4 h-4 mr-2" /> Edit reference</DropdownMenuItem>
            <DropdownMenuItem v-if="canReverse && canAct(p)" class="text-destructive" @select="emit('reverse', p)"><Icon name="lucide:undo-2" class="w-4 h-4 mr-2" /> Reverse payment</DropdownMenuItem>
          </AppDropdownMenuContent>
        </DropdownMenu>
      </li>
    </AppGroupedList>
    <div v-if="hasMore" class="flex justify-center">
      <AppButton variant="outline" size="sm" :disabled="loadingMore" @click="more">Show More</AppButton>
    </div>
    <ReceivablesRecordPaymentSheet v-if="canRecord" v-model:open="assignOpen" :org-id="orgId" :prefill="assignPrefill" @recorded="onAssigned" />
    <PaymentRefundSheet v-if="canReverse" v-model:open="refundOpen" :org-id="orgId" :transaction-id="refundId" @asked="emit('changed')" />
  </section>
</template>
