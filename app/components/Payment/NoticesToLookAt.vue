<!--
  PaymentNoticesToLookAt — "I've sent it" notices that have waited 10 days or
  more (docs/spec-payment-options.md §6.4, W.4), on the collections desk under
  the stages: who, how much, when. A notice is never a payment; these are the
  ones no bank line has settled yet.

  For whoever may match (`canMatch` from GET /api/org/money/notices):
    Find It         the feed's unmatched rows of that amount from 2 days before
                    it was sent to 30 after, each with Record (confirms the
                    notice's home on the row, then the record sheet)
    Record Payment  the record sheet pre-filled from the notice
    Dismiss         sets it aside. No email is sent to the owner.

  Before the payment-options schema (the route answers 503) it shows nothing.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { noticeWords } from "#core/shared/payments/notices";
import type { OfflineMethod } from "#core/shared/receivables/record";
import type { RecordPrefill } from "~/components/Receivables/RecordPaymentSheet.vue";
import { errorOf, fdate, money } from "~/components/Receivables/receivables";

interface Notice {
  id: string;
  method: string;
  amount: number;
  sent_on: string;
  reference: string | null;
  memberId: string | null;
  name: string | null;
  unit: string | null;
  unitId?: string | null;
  stale: boolean;
}
interface FoundRow { id: string; date: string | null; amount: number | null; accountName?: string | null; name?: string | null; match_kind?: string | null }

const props = defineProps<{ orgId: string; version: number }>();
const emit = defineEmits<{ changed: [] }>();

const { data, refresh } = useAsyncData<{ notices: Notice[]; canMatch: boolean } | null>(
  () => `desk-stale-notices-${props.orgId}`,
  () => $fetch<{ notices: Notice[]; canMatch: boolean }>("/api/org/money/notices", { query: { orgId: props.orgId } }).catch(() => null),
  { server: false, watch: [() => props.orgId, () => props.version], default: () => null },
);
const stale = computed(() => (data.value?.notices ?? []).filter((n) => n.stale));
const canMatch = computed(() => !!data.value?.canMatch);

const who = (n: Notice) => [n.name ?? "A household", n.unit ? `Unit ${n.unit}` : null].filter(Boolean).join(" · ");
const words = (n: Notice) => noticeWords(n).replace(/, on its way$/, "");

/** How the notice's way of sending reads as a recorded method. Bank bill pay mails a check. */
const METHOD: Record<string, OfflineMethod> = { zelle: "zelle", check: "check", bill_pay: "check", wire: "wire", other: "other" };

const shift = (day: string, days: number) => {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

// ── Find It ──────────────────────────────────────────────────────────────────
const found = reactive<Record<string, { rows: FoundRow[]; error: string } | undefined>>({});
const saving = useSaving({ rows: true });
async function findIt(n: Notice) {
  await saving.run(n.id, async () => {
    try {
      const res = await $fetch<{ transactions: FoundRow[] }>("/api/org/bank/transactions", {
        query: { orgId: props.orgId, match_kind: "none", pending: "false", from: shift(n.sent_on, -2), to: shift(n.sent_on, 30), limit: 200 },
      });
      const cents = Math.round(n.amount * 100);
      found[n.id] = { rows: res.transactions.filter((r) => Math.round((r.amount ?? 0) * 100) === cents), error: "" };
    } catch (e) {
      const status = (e as { statusCode?: number })?.statusCode;
      found[n.id] = { rows: [], error: status === 403 || status === 404 || status === 409 ? "The bank feed isn't available to look in here." : errorOf(e) };
    }
  }, { button: "find" });
}

// ── Record ───────────────────────────────────────────────────────────────────
const recordOpen = ref(false);
const prefill = ref<RecordPrefill | null>(null);
const fromNotice = (n: Notice): RecordPrefill => ({
  memberId: n.memberId,
  amount: n.amount,
  method: METHOD[n.method] ?? "other",
  reference: n.reference ?? "",
  noticeId: n.id,
  noticeWords: noticeWords(n),
});
function recordPayment(n: Notice) {
  prefill.value = fromNotice(n);
  recordOpen.value = true;
}
async function recordRow(n: Notice, r: FoundRow) {
  await saving.run(n.id, async () => {
    if (n.unitId) {
      try {
        await $fetch(`/api/org/bank/transactions/${encodeURIComponent(r.id)}/party`, { method: "POST", body: { orgId: props.orgId, unit: n.unitId } });
      } catch (e) {
        toast.error(errorOf(e));
        return;
      }
    }
    prefill.value = { ...fromNotice(n), amount: r.amount ?? n.amount, receivedOn: r.date ?? undefined, bankRow: { id: r.id } };
    recordOpen.value = true;
  }, { button: `row-${r.id}` });
}

// ── Dismiss ──────────────────────────────────────────────────────────────────
async function dismiss(n: Notice) {
  await saving.run(n.id, async () => {
    try {
      await $fetch(`/api/org/money/notices/${encodeURIComponent(n.id)}/dismiss`, { method: "POST", body: { orgId: props.orgId } });
      toast.success("Notice set aside");
      await refresh();
    } catch (e) {
      toast.error(errorOf(e));
      await refresh();
    }
  }, { button: "dismiss" });
}

function recorded() {
  void refresh();
  emit("changed");
}
</script>

<template>
  <section v-if="stale.length" class="space-y-3" aria-labelledby="desk-notices-title" data-testid="desk-stale-notices">
    <div class="space-y-0.5">
      <h2 id="desk-notices-title" class="type-card t-text">Notices to look at</h2>
      <GuideHint id="notice-stale" />
      <p class="text-sm t-text-muted">They said a payment was on its way 10 or more days ago, and nothing has matched it yet.</p>
    </div>
    <AppGroupedList as="ul" aria-label="Notices to look at">
      <li v-for="n in stale" :key="n.id" class="space-y-2 px-4 py-3" :data-notice="n.id">
        <div class="flex flex-wrap items-start gap-3">
          <div class="min-w-0 flex-1 space-y-0.5">
            <p class="text-sm font-medium t-text">{{ who(n) }}</p>
            <p class="text-xs t-text-muted tabular-nums">{{ words(n) }}<template v-if="n.reference"> · {{ n.reference }}</template></p>
          </div>
          <div v-if="canMatch" class="flex flex-wrap gap-2">
            <AppButton size="sm" variant="outline" :saving="saving.is(n.id, 'find')" :disabled="saving.is(n.id)" data-testid="notice-find" @click="findIt(n)">Find It</AppButton>
            <AppButton size="sm" variant="outline" :disabled="saving.is(n.id)" data-testid="notice-record" @click="recordPayment(n)">Record Payment</AppButton>
            <AppButton size="sm" variant="ghost" :saving="saving.is(n.id, 'dismiss')" :disabled="saving.is(n.id)" data-testid="notice-dismiss" @click="dismiss(n)">Dismiss</AppButton>
          </div>
        </div>
        <template v-if="found[n.id]">
          <p v-if="found[n.id]!.error" class="text-sm t-text-muted" data-testid="notice-found-error">{{ found[n.id]!.error }}</p>
          <p v-else-if="!found[n.id]!.rows.length" class="text-sm t-text-muted" data-testid="notice-found-none">
            No bank line of {{ money(n.amount) }} from {{ fdate(shift(n.sent_on, -2)) }} to {{ fdate(shift(n.sent_on, 30)) }}.
          </p>
          <ul v-else class="space-y-1" data-testid="notice-found">
            <li v-for="r in found[n.id]!.rows" :key="r.id" class="flex flex-wrap items-center gap-3">
              <span class="min-w-0 flex-1 text-sm t-text-muted tabular-nums">
                {{ money(r.amount ?? 0) }} · {{ fdate(r.date) }}<template v-if="r.accountName"> · {{ r.accountName }}</template><template v-if="r.name"> · {{ r.name }}</template>
              </span>
              <AppButton size="sm" variant="outline" :saving="saving.is(n.id, `row-${r.id}`)" :disabled="saving.is(n.id)" @click="recordRow(n, r)">Record</AppButton>
            </li>
          </ul>
        </template>
      </li>
    </AppGroupedList>

    <ReceivablesRecordPaymentSheet v-model:open="recordOpen" :org-id="orgId" :prefill="prefill" @recorded="recorded" />
  </section>
</template>
