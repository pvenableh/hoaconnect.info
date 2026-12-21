<!--
  BankPayerSuggestions — whose payment each open deposit at the bank could be
  (docs/spec-payment-options.md §3.5, §6.4, W.4): the suggested home and why,
  in words ("Same name as Unit 4B's payments, and they told us they sent
  $350.00 on Dec 18").

  Record confirms the home (`party.post`) and opens the record sheet pre-filled
  from the row: method (Zelle when the bank says so), household, the notice
  and the split. Nothing records itself: a strong suggestion only pre-fills.
  A `pick` shows its choices and no default.

  On Bank it is given the matches answer's `payers`; on Receive it reads GET
  /api/org/bank/matches itself and shows nothing when the community has no
  feed or the caller cannot match. Confirming a home is for those who may
  match (`canMatch`); the others see the suggestion and who confirms it.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { noticeWords } from "#core/shared/payments/notices";
import type { RecordPrefill } from "~/components/Receivables/RecordPaymentSheet.vue";
import { errorOf, fdate, money, type MatchesAnswer, type PayerProposal } from "./bank";

const props = defineProps<{
  orgId: string;
  version: number;
  /** Given by Bank's matches; else read here. */
  payers?: PayerProposal[] | null;
  viewer?: MatchesAnswer["viewer"] | null;
}>();
const emit = defineEmits<{ changed: [] }>();

const own = useAsyncData<MatchesAnswer | null>(
  () => `bank-payers-${props.orgId}-${props.payers === undefined ? "own" : "given"}`,
  async () => (props.payers === undefined ? await $fetch<MatchesAnswer>("/api/org/bank/matches", { query: { orgId: props.orgId } }).catch(() => null) : null),
  { server: false, watch: [() => props.orgId, () => props.version], default: () => null },
);
const list = computed<PayerProposal[]>(() => (props.payers !== undefined ? (props.payers ?? []) : (own.data.value?.payers ?? [])));
const who = computed(() => (props.payers !== undefined ? props.viewer : own.data.value?.viewer) ?? null);
const canConfirm = computed(() => !!who.value?.canMatch);

/** The row as the bank shows it; the feed's names only for those who get them. */
const rowTitle = (p: PayerProposal) => `${money(p.transaction.amount ?? 0)}${p.transaction.name ? ` · ${p.transaction.name}` : ""}`;
const rowMeta = (p: PayerProposal) => [p.transaction.accountName, fdate(p.transaction.date)].filter(Boolean).join(" · ");

/** Why, in words, the reasons strongest first. */
function why(p: PayerProposal): string {
  const home = p.unitLabel ?? "that home";
  const parts = p.reasons.map((r) => {
    if (r === "name") return `same name as ${home}'s payments`;
    if (r === "notice") return p.notice ? `they told us they sent ${money(p.notice.amount)} on ${fdate(p.notice.sentOn)}` : "they told us they sent it";
    if (r === "unit_in_text") return `the bank's words name ${home}`;
    if (r === "memory") return `this payer was ${home} before`;
    return `${home} owes exactly this`;
  });
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}` : (parts[0] ?? "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
function pickWords(p: PayerProposal): string {
  const homes = p.others.map((o) => o.unitLabel ?? "A home");
  if (p.reasons.every((r) => r === "amount")) return `${homes[0] ?? "One home"} owes exactly this, but the amount alone is not enough to say. Pick the home if you know it.`;
  return `The clues point at ${homes.length > 2 ? `${homes.slice(0, -1).join(", ")} and ${homes.at(-1)}` : homes.join(" and ")}. Pick the one it is.`;
}
const STRENGTH = { strong: "Strong match", likely: "Likely", pick: "Pick one" } as const;

// ── Record: confirm the home, then the sheet ─────────────────────────────────
const saving = useSaving({ rows: true });
const recordOpen = ref(false);
const prefill = ref<RecordPrefill | null>(null);

async function record(p: PayerProposal, unitId: string, memberId: string | null) {
  await saving.run(p.rowId, async () => {
    try {
      await $fetch(`/api/org/bank/transactions/${encodeURIComponent(p.rowId)}/party`, { method: "POST", body: { orgId: props.orgId, unit: unitId } });
    } catch (e) {
      toast.error(errorOf(e));
      return;
    }
    const n = unitId === p.unitId ? p.notice : null;
    prefill.value = {
      ...(memberId ? { memberId } : { unitId }),
      amount: p.transaction.amount ?? 0,
      receivedOn: p.transaction.date ?? undefined,
      method: p.method,
      reference: p.reference,
      bankRow: { id: p.rowId },
      noticeId: n?.id ?? null,
      noticeWords: n ? noticeWords({ amount: n.amount, method: n.method, sent_on: n.sentOn }) : null,
    };
    recordOpen.value = true;
  }, { button: unitId });
}
function recorded() {
  void own.refresh();
  emit("changed");
}
</script>

<template>
  <div v-if="list.length" class="space-y-2" data-testid="bank-payer-suggestions">
    <h3 class="text-sm font-medium t-text">Whose payment is this</h3>
    <GuideHint id="suggested-home" />
    <ul class="divide-y rounded-xl border">
      <li v-for="p in list" :key="p.rowId" class="space-y-2 p-3" :data-payer-row="p.rowId" :data-strength="p.strength">
        <div class="flex flex-wrap items-start gap-3">
          <div class="min-w-0 flex-1 space-y-0.5">
            <p class="text-sm font-medium t-text tabular-nums">{{ rowTitle(p) }}</p>
            <p class="text-xs t-text-muted">{{ rowMeta(p) }}</p>
          </div>
          <AppStatusDot :tone="p.strength === 'strong' ? 'good' : p.strength === 'likely' ? 'info' : 'warn'" :label="STRENGTH[p.strength]" />
        </div>

        <template v-if="p.strength !== 'pick' && p.unitId">
          <p class="text-sm t-text" data-testid="payer-why"><span class="font-medium">{{ p.unitLabel }}</span> · {{ why(p) }}.</p>
          <div v-if="canConfirm" class="flex justify-end">
            <AppButton size="sm" variant="outline" :saving="saving.is(p.rowId, p.unitId)" :disabled="saving.is(p.rowId)" data-testid="payer-record" @click="record(p, p.unitId, p.memberId)">
              Record
            </AppButton>
          </div>
        </template>
        <template v-else>
          <p class="text-sm t-text-muted" data-testid="payer-pick">{{ pickWords(p) }}</p>
          <div v-if="canConfirm" class="flex flex-wrap justify-end gap-2">
            <AppButton
              v-for="o in p.others"
              :key="o.unitId"
              size="sm"
              variant="outline"
              :saving="saving.is(p.rowId, o.unitId)"
              :disabled="saving.is(p.rowId)"
              data-testid="payer-pick-home"
              @click="record(p, o.unitId, o.memberId)"
            >
              Record as {{ o.unitLabel ?? "this home" }}
            </AppButton>
          </div>
        </template>
        <p v-if="!canConfirm" class="text-xs t-text-muted">An admin or a board member confirms the home, then it can be recorded.</p>
      </li>
    </ul>

    <ReceivablesRecordPaymentSheet v-model:open="recordOpen" :org-id="orgId" :prefill="prefill" @recorded="recorded" />
  </div>
</template>
