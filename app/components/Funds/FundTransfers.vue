<!--
  FundTransfers — money moved between funds (docs/spec-funds.md §4, Q8). Lists
  the community's transfers with each approval's state, proposes one in a sheet
  (POST /api/org/funds/transfers), records an approved one done with its date
  and bank reference, and withdraws a proposal nobody has decided. The same
  approval rule as spending decides it on the Approvals page; nothing here
  decides. `canMove` false (a reader who cannot move funds) hides the actions.
  With `loansOn`, a new-money transfer may be recorded as a loan with a
  repayment date (docs/plan-payment-options.md §3.4).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { transferKindLabel, type TransferKind } from "#core/shared/funds/bank-move";
import TransferKindChoice from "./TransferKindChoice.vue";
import { failureReason } from "#core/shared/failure-reason";
import { needsVote, transferRefusal } from "#core/shared/funds/florida";

interface FundOption { id: string; name: string; kind: string; status: string }
interface Transfer {
  id: string;
  from_name: string | null;
  to_name: string | null;
  amount: number;
  date: string | null;
  reason: string;
  kind: TransferKind;
  status: "proposed" | "approved" | "rejected" | "done" | "void";
  reference: string | null;
  date_created: string | null;
  approval: { id: string; state: string | null; needed: number | null } | null;
}

const props = withDefaults(defineProps<{ orgId: string; funds: FundOption[]; canMove?: boolean; loansOn?: boolean }>(), { canMove: true, loansOn: false });
const emit = defineEmits<{ changed: [] }>();
// Before the first await, as defineExpose must be; startPropose is hoisted.
defineExpose({ startPropose });
const { confirm } = useConfirm();
const { buildOrgPath } = useOrgNavigation();

const { data, status, refresh } = await useAsyncData(
  () => `fund-transfers-${props.orgId}`,
  () => $fetch<{ transfers: Transfer[] }>("/api/org/funds/transfers", { query: { orgId: props.orgId } }),
  { server: false, default: () => ({ transfers: [] as Transfer[] }) }
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const transfers = computed(() => data.value?.transfers ?? []);
const openFunds = computed(() => props.funds.filter((f) => f.status !== "closed"));
const kindOf = (id: string) => props.funds.find((f) => f.id === id)?.kind;
const nameOf = (id: string) => props.funds.find((f) => f.id === id)?.name ?? "the fund";

const money = (v: number | null | undefined) => (v ?? 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
const fdate = (d?: string | null) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
const errorOf = (e: any) => failureReason(e, "That didn't work.");

const STATUS: Record<string, { text: string; class: string }> = {
  proposed: { text: "Waiting for approval", class: "bg-info/15 text-info" },
  approved: { text: "Approved, not yet moved", class: "bg-warning/15 text-warning" },
  rejected: { text: "Rejected", class: "bg-destructive/15 text-destructive" },
  done: { text: "Done", class: "bg-success/15 text-success" },
  void: { text: "Withdrawn", class: "t-bg-subtle t-text-muted" },
};

// ── Propose ──────────────────────────────────────────────────────────────────
const proposeOpen = ref(false);
const proposing = useSaving();
const proposeError = ref("");
const draft = ref({ from: "", to: "", amount: null as number | null, reason: "", kind: "fund_move" as TransferKind, isLoan: false, repayBy: "", repays: "" });

interface Prefill {
  from: string;
  to: string;
  amount: number;
  kind?: TransferKind;
  reason?: string;
  /** The loan this one pays back. */
  repays?: string;
}

// ── Florida's reserve rules (core/shared/funds/florida.ts) ───────────────────
const { rules } = useFundRules(() => props.orgId);
const vote = ref({ heldOn: "", result: "" });
const ruleFund = (id: string) => rules.value.funds.find((f) => f.id === id);
const votes = computed(() => needsVote(rules.value.law, ruleFund(draft.value.from), draft.value.kind));
/** What no vote can change (SIRS money). */
const blocked = computed(() => {
  const r = transferRefusal({ law: rules.value.law, from: ruleFund(draft.value.from), to: ruleFund(draft.value.to), kind: draft.value.kind, vote: { held_on: "0000-01-01", result: "-" }, today: "9999-12-31" });
  return r?.message ?? "";
});
const assessmentNote = computed(() => {
  const from = ruleFund(draft.value.from);
  if (rules.value.law !== "fl_718" || from?.kind !== "special_assessment" || draft.value.kind === "bank_move") return "";
  return `Special assessment money is used only for its stated purpose (718.116(10))${from.purpose ? `: ${from.purpose}` : "."}`;
});

function startPropose(prefill?: Prefill | null) {
  const operating = openFunds.value.find((f) => f.kind === "operating");
  const other = openFunds.value.find((f) => f.kind !== "operating");
  draft.value = {
    from: prefill?.from ?? operating?.id ?? "",
    to: prefill?.to ?? other?.id ?? "",
    amount: prefill?.amount ?? null,
    reason: prefill?.reason ?? "",
    kind: prefill?.kind ?? "fund_move",
    isLoan: false,
    repayBy: "",
    repays: prefill?.repays ?? "",
  };
  vote.value = { heldOn: "", result: "" };
  proposeError.value = "";
  proposeOpen.value = true;
}

const offersLoan = computed(() => props.loansOn && draft.value.kind === "fund_move" && !draft.value.repays);
const lending = computed(() => offersLoan.value && draft.value.isLoan);
const canPropose = computed(
  () =>
    !!draft.value.from && !!draft.value.to && draft.value.from !== draft.value.to && Number(draft.value.amount) > 0 && !!draft.value.reason.trim() &&
    (!lending.value || !!draft.value.repayBy) && !blocked.value && (!votes.value || (!!vote.value.heldOn && !!vote.value.result.trim()))
);

async function propose() {
  if (!canPropose.value) return;
  await proposing.run(async () => {
    proposeError.value = "";
    try {
      await $fetch("/api/org/funds/transfers", {
        method: "POST",
        body: {
          orgId: props.orgId,
          transfer: {
            from_fund: draft.value.from, to_fund: draft.value.to, amount: Number(draft.value.amount), reason: draft.value.reason.trim(), kind: draft.value.kind,
            ...(lending.value ? { is_loan: true, repay_by: draft.value.repayBy } : {}),
            ...(draft.value.repays ? { repays: draft.value.repays } : {}),
            ...(votes.value ? { vote: { held_on: vote.value.heldOn, result: vote.value.result.trim() } } : {}),
          },
        },
      });
      toast.success("Transfer proposed. The board can approve it now.");
      proposeOpen.value = false;
      await refresh();
      emit("changed");
    } catch (e) {
      proposeError.value = errorOf(e);
    }
  });
}

// ── Done ─────────────────────────────────────────────────────────────────────
const doneFor = ref<Transfer | null>(null);
const doneOpen = computed({ get: () => !!doneFor.value, set: (v) => { if (!v) doneFor.value = null; } });
const doneForm = ref({ date: "", reference: "" });
const recording = useSaving();
const doneError = ref("");
/** It can never be recorded (Florida's reserve rules, a loan already repaid): offer to withdraw it. */
const doneRefused = ref(false);
const NEVER_DONE = new Set(["vote_required", "vote_date", "sirs_reserve", "repays_too_much"]);

function startDone(t: Transfer) {
  doneForm.value = { date: new Date().toISOString().slice(0, 10), reference: "" };
  doneError.value = "";
  doneRefused.value = false;
  doneFor.value = t;
}

async function recordDone() {
  const transfer = doneFor.value;
  if (!transfer) return;
  await recording.run(async () => {
    doneError.value = "";
    try {
      await $fetch(`/api/org/funds/transfers/${transfer.id}/done`, {
        method: "POST",
        body: { orgId: props.orgId, date: doneForm.value.date || null, reference: doneForm.value.reference.trim() || null },
      });
      toast.success("Transfer recorded");
      doneFor.value = null;
      await refresh();
      emit("changed");
    } catch (e) {
      doneError.value = errorOf(e);
      doneRefused.value = NEVER_DONE.has(String((e as { data?: { data?: { reason?: unknown } } })?.data?.data?.reason ?? ""));
    }
  });
}

// ── Void ─────────────────────────────────────────────────────────────────────
const withdrawing = useSaving({ rows: true });
async function voidTransfer(t: Transfer) {
  const ok = await confirm({
    title: "Withdraw this transfer?",
    body: `${money(t.amount)} from ${t.from_name ?? "a fund"} to ${t.to_name ?? "a fund"} ${t.status === "approved" ? "will not be made" : "will no longer wait for approval"}.`,
    confirmLabel: "Withdraw",
    destructive: true,
  });
  if (!ok) return;
  await withdrawing.run(t.id, async () => {
    try {
      await $fetch(`/api/org/funds/transfers/${t.id}/void`, { method: "POST", body: { orgId: props.orgId } });
      toast.success("Transfer withdrawn");
      doneFor.value = null;
      await refresh();
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="fund-transfers-title" data-testid="fund-transfers">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0 space-y-1">
        <h2 id="fund-transfers-title" class="type-card t-text">Transfers</h2>
        <p class="text-sm t-text-muted">
          Moving money between funds needs the same approval as spending, on the
          <NuxtLink :to="buildOrgPath('/approvals')" class="underline">Approvals page</NuxtLink>.
        </p>
      </div>
      <AppButton v-if="canMove" size="sm" :disabled="openFunds.length < 2" data-testid="propose-transfer" @click="startPropose()">
        <Icon name="lucide:arrow-left-right" class="w-4 h-4 mr-1.5" /> Propose a transfer
      </AppButton>
    </header>

    <div v-if="pending && !transfers.length" class="py-6 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading transfers" /></div>
    <p v-else-if="!transfers.length" class="text-sm t-text-muted">No transfers yet.</p>
    <GuideHint id="transfer-bank" v-if="canMove && transfers.some((t) => t.status === 'approved')" />
    <ul v-if="transfers.length" class="divide-y rounded-xl border">
      <li v-for="t in transfers" :key="t.id" class="p-3 sm:p-4 space-y-2" :data-transfer="t.id">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="font-medium t-text">
              {{ money(t.amount) }} <span class="t-text-muted font-normal">from</span> {{ t.from_name ?? "a fund" }}
              <span class="t-text-muted font-normal">to</span> {{ t.to_name ?? "a fund" }}
            </p>
            <p class="text-sm t-text-muted">{{ t.reason }}</p>
            <p v-if="t.kind === 'bank_move'" class="text-xs t-text-muted" data-testid="transfer-bank-move">{{ transferKindLabel("bank_move", t.to_name ?? "The fund") }}. No fund balance changes.</p>
            <p class="text-xs t-text-muted">
              <template v-if="t.status === 'done'">Moved {{ fdate(t.date) }}<template v-if="t.reference"> · ref {{ t.reference }}</template></template>
              <template v-else>Proposed {{ fdate(t.date_created) }}</template>
            </p>
          </div>
          <span class="rounded-md px-2 py-0.5 text-xs font-medium shrink-0" :class="STATUS[t.status]?.class" :data-status="t.status">
            {{ STATUS[t.status]?.text ?? t.status }}
          </span>
        </div>
        <div v-if="canMove && (t.status === 'approved' || t.status === 'proposed')" class="flex justify-end gap-2">
          <AppButton v-if="t.status === 'proposed'" size="sm" variant="outline" :saving="withdrawing.is(t.id)" saving-label="Withdrawing…" @click="voidTransfer(t)">Withdraw</AppButton>
          <AppButton v-else size="sm" :data-record-done="t.id" @click="startDone(t)">Record as moved</AppButton>
        </div>
      </li>
    </ul>

    <AppBottomSheet v-model:open="proposeOpen" title="Propose a transfer" size="md">
      <form :ref="proposing.root" class="space-y-4" novalidate data-testid="transfer-form" @submit.prevent="propose">
        <div class="grid gap-4 sm:grid-cols-2">
          <div class="space-y-1.5">
            <Label for="tr-from">From</Label>
            <select id="tr-from" v-model="draft.from" class="w-full px-3 py-2 border rounded-md bg-background">
              <option v-for="f in openFunds" :key="f.id" :value="f.id">{{ f.name }}</option>
            </select>
          </div>
          <div class="space-y-1.5">
            <Label for="tr-to">To</Label>
            <select id="tr-to" v-model="draft.to" class="w-full px-3 py-2 border rounded-md bg-background">
              <option v-for="f in openFunds" :key="f.id" :value="f.id">{{ f.name }}</option>
            </select>
          </div>
        </div>
        <div class="space-y-1.5">
          <Label for="tr-amount">Amount</Label>
          <div class="flex items-center gap-1.5">
            <span class="t-text-muted">$</span>
            <AppInput id="tr-amount" v-model.number="draft.amount" type="number" min="0" step="0.01" placeholder="0.00" class="flex-1" />
          </div>
        </div>
        <TransferKindChoice v-if="draft.from && draft.to && draft.from !== draft.to" v-model="draft.kind" :from="nameOf(draft.from)" :to="nameOf(draft.to)" />
        <div class="space-y-1.5">
          <Label for="tr-reason">Why</Label>
          <AppInput id="tr-reason" v-model="draft.reason" maxlength="1000" placeholder="e.g. Annual reserve contribution" />
        </div>
        <div v-if="offersLoan" class="space-y-3" data-testid="transfer-loan">
          <label class="flex items-start gap-2 text-sm t-text">
            <input v-model="draft.isLoan" type="checkbox" class="mt-1" />
            <span>This is a loan. {{ nameOf(draft.to) }} will pay it back.</span>
          </label>
          <div v-if="draft.isLoan" class="space-y-1.5">
            <Label for="tr-repay">Repay by</Label>
            <DateInput id="tr-repay" v-model="draft.repayBy" />
          </div>
        </div>
        <p v-if="draft.from && draft.from === draft.to" class="text-sm text-warning">Pick two different funds.</p>
        <p v-if="blocked" role="alert" class="text-sm text-destructive" data-testid="transfer-blocked">{{ blocked }}</p>
        <div v-else-if="votes" class="space-y-3" data-testid="transfer-vote">
          <p class="text-sm t-text-muted">Reserve money moves only after the owners vote for it.</p>
          <div class="space-y-1.5">
            <Label for="tr-vote-date">Date of the vote</Label>
            <DateInput id="tr-vote-date" v-model="vote.heldOn" />
          </div>
          <div class="space-y-1.5">
            <Label for="tr-vote-result">Meeting and result</Label>
            <AppInput id="tr-vote-result" v-model="vote.result" maxlength="500" placeholder="e.g. Annual meeting: 31 of 40 units in favor" />
          </div>
        </div>
        <p v-if="assessmentNote" class="text-sm text-warning" data-testid="assessment-note">{{ assessmentNote }}</p>
        <LawReserveTransferNote :org-id="orgId" :from-kind="kindOf(draft.from)" :to-kind="kindOf(draft.to)" />
        <p v-if="proposeError" role="alert" class="text-sm text-destructive">{{ proposeError }}</p>
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="outline" class="rounded-md" @click="proposeOpen = false">Cancel</AppButton>
          <AppButton type="submit" class="rounded-md" :saving="proposing.is()" saving-label="Proposing…" :disabled="!canPropose">Propose</AppButton>
        </div>
      </form>
    </AppBottomSheet>

    <AppBottomSheet v-model:open="doneOpen" title="Record the transfer as moved" size="sm">
      <form v-if="doneFor" :ref="recording.root" class="space-y-4" novalidate @submit.prevent="recordDone">
        <p class="text-sm t-text-muted">
          {{ money(doneFor.amount) }} from {{ doneFor.from_name }} to {{ doneFor.to_name }}. {{ doneFor.kind === "bank_move" ? "No fund balance changes." : "From now it counts in both funds' balances." }}
        </p>
        <div class="space-y-1.5">
          <Label for="done-date">Date it moved</Label>
          <DateInput id="done-date" v-model="doneForm.date" />
        </div>
        <div class="space-y-1.5">
          <Label for="done-ref">Bank reference (optional)</Label>
          <AppInput id="done-ref" v-model="doneForm.reference" maxlength="80" />
        </div>
        <p v-if="doneError" role="alert" class="text-sm text-destructive">{{ doneError }}</p>
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="outline" class="rounded-md" @click="doneFor = null">Cancel</AppButton>
          <AppButton v-if="doneRefused && doneFor" type="button" variant="outline" data-testid="withdraw-refused" :saving="withdrawing.is(doneFor.id)" saving-label="Withdrawing…" @click="voidTransfer(doneFor)">Withdraw transfer</AppButton>
          <AppButton type="submit" class="rounded-md" :saving="recording.is()">Record</AppButton>
        </div>
      </form>
    </AppBottomSheet>
  </section>
</template>
