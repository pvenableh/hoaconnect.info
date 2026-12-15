<!--
  DepositsTab — the Deposits tab (docs/spec-receivables.md §2, §6): each
  deposit with its count, the payments' total, the bank's total and the
  difference. An open deposit closes with the bank's total (the recorder's
  call) or is voided while empty. Before the schema is applied the route
  answers 409 and the tab says so calmly.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsMoney, depositsUnavailable, errorOf, fdate, type DepositRow } from "./receivables";
import { NO_HINTS, loadDepositHints, type DepositHints } from "~/components/Bank/depositHints";

const props = defineProps<{ orgId: string; canRecord: boolean; version: number }>();
const emit = defineEmits<{ close: [deposit: DepositRow]; changed: [] }>();

const { confirm } = useConfirm();
const { data, status, error, refresh } = useAsyncData(
  () => `receivables-deposits-${props.orgId}`,
  async () => {
    try {
      return { deposits: (await $fetch<{ deposits: DepositRow[] }>("/api/org/receivables/deposits", { query: { orgId: props.orgId, limit: 100 } })).deposits, off: false };
    } catch (e) {
      if (depositsUnavailable(e)) return { deposits: [] as DepositRow[], off: true };
      throw e;
    }
  },
  { server: false, watch: [() => props.orgId, () => props.version], default: () => ({ deposits: [] as DepositRow[], off: false }) },
);
// Only the first read: the list stays up through a reread.
const pending = useFirstLoad(
  computed(() => status.value === "idle" || status.value === "pending"),
  () => props.orgId,
);

// What the bank feed says about each closed deposit (docs/spec-bank-accounts.md §6). Quiet: no hints when the feed is off.
const { data: hints, refresh: refreshHints } = useAsyncData<DepositHints>(
  () => `receivables-deposit-hints-${props.orgId}`,
  () => loadDepositHints(props.orgId),
  { server: false, watch: [() => props.orgId, () => props.version], default: () => NO_HINTS },
);
async function hintMatched() {
  await refreshHints();
  emit("changed");
}

const STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: "Open", cls: "bg-info/15 text-info" },
  closed: { label: "Closed", cls: "bg-success/15 text-success" },
  void: { label: "Void", cls: "t-bg-subtle t-text-muted" },
};

const saving = useSaving({ rows: true });
async function voidDeposit(d: DepositRow) {
  const ok = await confirm({ title: "Void this deposit?", body: "It is empty, so nothing is lost. A voided deposit is kept in the list.", confirmLabel: "Void Deposit", destructive: true });
  if (!ok) return;
  await saving.run(d.id, async () => {
    try {
      await $fetch(`/api/org/receivables/deposits/${encodeURIComponent(d.id)}`, { method: "PATCH", body: { orgId: props.orgId, action: "void" } });
      toast.success("Deposit voided");
      await refresh();
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
const diffText = (d: DepositRow) => {
  if (d.difference == null) return "";
  const c = Math.round(Math.abs(d.difference) * 100);
  return c === 0 ? "Matches the bank" : `${centsMoney(c)} ${d.difference < 0 ? "less" : "more"} at the bank`;
};
</script>

<template>
  <section class="space-y-4" aria-labelledby="dp-title" data-testid="deposits-panel">
    <h2 id="dp-title" class="type-card t-text">Deposits</h2>
    <div v-if="pending" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading deposits" /></div>
    <AppEmptyState v-else-if="error" icon="lucide:landmark" title="Deposits aren't available" :description="errorOf(error)" size="sm">
      <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
    </AppEmptyState>
    <p v-else-if="data?.off" class="text-sm t-text-muted" data-testid="deposits-off">
      Bank deposits are not set up in this community yet. Payments you record are saved on their own for now.
    </p>
    <AppEmptyState v-else-if="!data?.deposits.length" icon="lucide:landmark" title="No deposits yet" description="Open one under Receive to group checks you take to the bank together." size="sm" />
    <AppGroupedList v-else as="ul" aria-label="Deposits" data-testid="deposits-list">
      <li v-for="d in data.deposits" :key="d.id" class="flex items-start gap-3 px-4 py-3" :data-deposit="d.id">
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="flex flex-wrap items-center gap-2 text-sm font-medium t-text">
            <span>{{ d.reference ? `Slip ${d.reference}` : "Deposit" }}</span>
            <span class="rounded-md px-2 py-0.5 text-xs font-medium" :class="STATUS[d.status]?.cls">{{ STATUS[d.status]?.label ?? d.status }}</span>
          </p>
          <p class="text-xs t-text-muted tabular-nums">
            {{ d.count }} {{ d.count === 1 ? "payment" : "payments" }}<template v-if="d.depositDate"> · deposited {{ fdate(d.depositDate) }}</template>
          </p>
          <p v-if="d.bankTotal != null" class="text-xs tabular-nums" :class="d.difference === 0 ? 't-text-muted' : 't-text'">
            Bank total {{ centsMoney(Math.round(d.bankTotal * 100)) }} · {{ diffText(d) }}
          </p>
          <BankDepositSeen
            v-if="d.status === 'closed'"
            :org-id="orgId"
            :deposit-id="d.id"
            :seen="hints?.seen[d.id] ?? null"
            :candidate="hints?.candidates[d.id] ?? null"
            :can-match="hints?.canMatch === true"
            :reread="hintMatched"
          />
        </div>
        <p class="text-sm font-medium tabular-nums t-text">{{ centsMoney(Math.round(d.total * 100)) }}</p>
        <DropdownMenu v-if="canRecord && d.status === 'open'">
          <DropdownMenuTrigger as-child>
            <AppButton variant="ghost" size="icon-sm" aria-label="More actions for this deposit"><Icon name="lucide:ellipsis" /></AppButton>
          </DropdownMenuTrigger>
          <AppDropdownMenuContent align="end">
            <DropdownMenuItem v-if="d.count" @select="emit('close', d)"><Icon name="lucide:landmark" class="w-4 h-4 mr-2" /> Close deposit</DropdownMenuItem>
            <DropdownMenuItem v-else class="text-destructive" :disabled="saving.is(d.id)" @select="voidDeposit(d)"><Icon name="lucide:ban" class="w-4 h-4 mr-2" /> Void deposit</DropdownMenuItem>
          </AppDropdownMenuContent>
        </DropdownMenu>
      </li>
    </AppGroupedList>
  </section>
</template>
