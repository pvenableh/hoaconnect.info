<!--
  BankFeed — Money hub › Bank (docs/spec-bank-accounts.md §6): the accounts
  with their balance and 30-day trend, each fund against the bank, the
  matches to confirm and the feed with filters. Admins and board seats read it
  (money:read); acting on a row is `money:enter`, and the routes decide again.
  A row dated before the books' start (`beforeStart`) says so and offers no
  record or match action: it is Past Years' (docs/spec-past-books.md §3).
  Before the bank schema is applied (or below Track) it says so calmly.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import {
  OFF_TEXT, accountLabel, bankOff, errorOf, fdate, money,
  type AccountsAnswer, type BankAccount, type BankRow,
} from "./bank";
import { usePayoutsVersion } from "./payouts";
import { checkNumberFromRow, methodFromRow } from "#core/shared/bank/record-from-row";
import type { RecordPrefill } from "~/components/Receivables/RecordPaymentSheet.vue";
import type { QueueGroup } from "./PayeeGroups.vue";
import { expenseCategoryLabel } from "#core/shared/finance/categories";
import SweepCard from "~/components/Funds/SweepCard.vue";

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const { isAdminOfCurrentDomain } = useCurrentDomainAccess();
const { can } = useCapabilities();
const phone = usePhoneLayout();
const canAct = computed(() => isAdminOfCurrentDomain.value || can("money:enter"));

/** Bumped after a write so the matches and the feed read again. */
const version = ref(0);
const changed = () => {
  version.value += 1;
  return refreshAll();
};

interface Due { from: string; fromName: string | null; to: string; toName: string | null; amount: number }
interface Loaded { off: "schema" | "level" | null; accounts: BankAccount[]; fundVsBank: NonNullable<AccountsAnswer["fundVsBank"]>; dues: Due[]; underReview?: AccountsAnswer["openingUnderReview"]; unidentified?: AccountsAnswer["unidentified"] }
const { data, status, error, refresh } = await useAsyncData<Loaded>(
  () => `bank-hub-${selectedOrgId.value}`,
  async () => {
    const empty: Loaded = { off: null, accounts: [], fundVsBank: [], dues: [] };
    if (!selectedOrgId.value) return empty;
    try {
      const r = await $fetch<AccountsAnswer>("/api/org/bank/accounts", { query: { orgId: selectedOrgId.value } });
      const funds = await $fetch<{ dueToFunds?: Due[] }>("/api/org/funds", { query: { orgId: selectedOrgId.value } }).catch(() => ({ dueToFunds: [] as Due[] }));
      return { off: null, accounts: (r.accounts as BankAccount[]) ?? [], fundVsBank: r.fundVsBank ?? [], dues: funds.dueToFunds ?? [], underReview: r.openingUnderReview ?? null, unidentified: r.unidentified ?? null };
    } catch (e) {
      const off = bankOff(e);
      if (off) return { ...empty, off };
      throw e;
    }
  },
  { server: false, watch: [selectedOrgId], default: () => ({ off: null, accounts: [], fundVsBank: [], dues: [] }) },
);
// Only the first read: a reread after a match must not swap the page for a spinner.
const pending = useFirstLoad(
  computed(() => status.value === "idle" || status.value === "pending"),
  () => selectedOrgId.value,
);
const off = computed(() => data.value?.off ?? null);
const accounts = computed(() => (data.value?.accounts ?? []).filter((a) => a.status !== "disconnected"));

// ── Accounts and funds ───────────────────────────────────────────────────────
function sparkline(a: BankAccount): string {
  const t = a.trend ?? [];
  if (t.length < 2) return "";
  const lo = Math.min(...t.map((p) => p.balance));
  const hi = Math.max(...t.map((p) => p.balance));
  const span = hi - lo || 1;
  return t.map((p, i) => `${((i / (t.length - 1)) * 100).toFixed(1)},${(22 - ((p.balance - lo) / span) * 20).toFixed(1)}`).join(" ");
}
/** "Reserve fund $52,000 · Reserve savings $50,000 · $2,000 is still in Operating". */
const fundLines = computed(() =>
  (data.value?.fundVsBank ?? [])
    .map((r) => {
      const held = accounts.value.filter((a) => a.status === "active" && a.fund === r.fundId);
      const still = (data.value?.dues ?? []).find((d) => d.to === r.fundId);
      return { id: r.fundId, fund: r, held, still };
    })
    .filter((l) => l.held.length || l.still),
);

// ── The feed ─────────────────────────────────────────────────────────────────
const filter = reactive({ account: "", match_kind: "", from: "", to: "" });
const MATCH_LABEL: Record<string, string> = { none: "Not matched", deposit: "Deposit", transfer: "Transfer", expense: "Expense", ignored: "Ignored", payout: "Payout", loan: "Loan" };
const rows = ref<Array<BankRow & { accountName: string | null }>>([]);
const hasMore = ref(false);
const hasLoans = ref(false);
const serverGroups = ref<Array<{ key: string; label: string; category: string; vendor: string | null; strength: string; reason: string | null; rowIds: string[]; count: number }>>([]);
const page = ref(1);
const feedLoading = ref(false);
const feedError = ref("");

const PAGE = 25;
/** `keep`: read the pages already on screen again, so a row's answer doesn't drop what Show More added. */
async function loadFeed(reset: boolean, keep = false) {
  if (!selectedOrgId.value || off.value) return;
  // The route gives 200 rows at most.
  if (reset) page.value = keep ? Math.min(page.value, 200 / PAGE) : 1;
  feedLoading.value = true;
  feedError.value = "";
  try {
    const r = await $fetch<{ transactions: Array<BankRow & { accountName: string | null }>; hasMore: boolean; groups?: typeof serverGroups.value }>("/api/org/bank/transactions", {
      query: { orgId: selectedOrgId.value, ...(reset ? { page: 1, limit: page.value * PAGE } : { page: page.value, limit: PAGE }), ...Object.fromEntries(Object.entries(filter).filter(([, v]) => v)) },
    });
    rows.value = reset ? r.transactions : [...rows.value, ...r.transactions];
    hasMore.value = r.hasMore;
    hasLoans.value = !!(r as { hasLoans?: boolean }).hasLoans;
    // Groups are read over the pages on screen: a Show More page adds its own, so they are joined by key.
    serverGroups.value = reset ? (r.groups ?? []) : mergeGroups(serverGroups.value, r.groups ?? []);
  } catch (e) {
    feedError.value = errorOf(e);
  } finally {
    feedLoading.value = false;
  }
}
function mergeGroups(a: typeof serverGroups.value, b: typeof serverGroups.value) {
  const out = [...a];
  for (const g of b) {
    const at = out.findIndex((x) => x.key === g.key && x.category === g.category && x.vendor === g.vendor);
    if (at < 0) out.push(g);
    else out[at] = { ...out[at]!, rowIds: [...out[at]!.rowIds, ...g.rowIds], count: out[at]!.count + g.count, strength: out[at]!.strength === "strong" && g.strength === "strong" ? "strong" : "suggest" };
  }
  return out;
}
const more = () => {
  page.value += 1;
  return loadFeed(false);
};
async function refreshAll() {
  await refresh();
  await loadFeed(true, true);
}
watch(() => [filter.account, filter.match_kind, filter.from, filter.to], () => void loadFeed(true));
watch(off, (o) => { if (o === null) void loadFeed(true); }, { immediate: true });

// ── Payee groups (docs/spec-bank-learner.md §7) ──
const queueGroups = computed<QueueGroup[]>(() =>
  serverGroups.value.map((g) => ({
    id: `${g.key}|${g.category}|${g.vendor ?? ""}`,
    key: g.key,
    label: g.label,
    category: g.category,
    vendor: g.vendor,
    count: g.count,
    total: g.rowIds.reduce((n, id) => n + (rows.value.find((r) => r.id === id)?.amount ?? 0), 0),
    reason: g.reason,
    strong: g.strength === "strong",
    rowIds: g.rowIds,
  })),
);
// ── Ask about these payees (spec §8): only when the community chose "ask first" ──
const { data: learnerAi, refresh: refreshLearnerAi } = await useAsyncData<{ setting: string } | null>(
  () => `bank-learner-ai-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value || !canAct.value) return null;
    return await $fetch<{ setting: string }>("/api/org/bank/learner-ai", { query: { orgId: selectedOrgId.value } }).catch(() => null);
  },
  { server: false, watch: [selectedOrgId], default: () => null },
);
const canAsk = computed(() => canAct.value && learnerAi.value?.setting === "ask");
const askError = ref("");
async function askAboutPayees() {
  await saving.run("ask-payees", async () => {
    askError.value = "";
    try {
      const r = await $fetch<{ asked: number; answered: number; more: number }>("/api/org/bank/transactions/classify-payees", { method: "POST", body: { orgId: selectedOrgId.value } });
      if (!r.asked) toast.success("No new payees to ask about");
      else {
        const more = r.more ? ` ${r.more} more are left; ask again to continue.` : "";
        toast.success(r.answered ? `The assistant has suggestions for ${r.answered} of ${r.asked} ${r.asked === 1 ? "payee" : "payees"}. Nothing is recorded until you confirm.${more}` : `The assistant couldn't tell from the names of ${r.asked === 1 ? "that payee" : "those payees"}.${more}`);
      }
      await changed();
    } catch (e) {
      askError.value = errorOf(e);
      await refreshLearnerAi();
    }
  });
}
/** One confirm per group, each sending the rows the person saw; the server writes only rows still waiting. */
async function confirmGroups(list: QueueGroup[]) {
  await saving.run(list.length === 1 ? list[0]!.id : "ticked", () => writeGroups(list));
  await changed();
}
async function writeGroups(list: QueueGroup[]) {
  let recorded = 0, left = 0, held = 0;
  try {
    for (const g of list) {
      const r = await $fetch<{ recorded: number; handled: number; notGroupable: number; held: unknown[] }>("/api/org/bank/transactions/confirm-group", {
        method: "POST",
        body: { orgId: selectedOrgId.value, key: g.key, rowIds: g.rowIds, category: g.category, vendor: g.vendor ?? null },
      });
      recorded += r.recorded;
      left += r.handled + r.notGroupable;
      held += r.held.length;
    }
    const tail = [held ? `${held} look${held === 1 ? "s" : ""} already recorded and ${held === 1 ? "was" : "were"} left for you` : "", left ? `${left} already handled` : ""].filter(Boolean).join("; ");
    toast.success(`${recorded} ${recorded === 1 ? "payment" : "payments"} recorded${tail ? ` (${tail})` : ""}`);
  } catch (e) {
    toast.error(errorOf(e));
  }
}
/** The row's own line when it has a suggestion, grouped or not. */
const suggestionText = (r: BankRow) =>
  r.suggestion?.kind === "expense" && r.suggestion.category ? `Suggested: ${expenseCategoryLabel(r.suggestion.category)}${r.suggestion.suggestedReason ? ` · ${r.suggestion.suggestedReason}` : ""}` : "";

// A row saves on its own, until the reread has landed.
const saving = useSaving({ rows: true });
async function setKind(r: BankRow, kind: "ignored" | "none") {
  await saving.run(r.id, async () => {
    try {
      await $fetch(`/api/org/bank/transactions/${encodeURIComponent(r.id)}`, { method: "PATCH", body: { orgId: selectedOrgId.value, match_kind: kind } });
      toast.success(kind === "ignored" ? "Row ignored" : "Row put back");
      await changed();
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
/** Undo a confirmed transfer pair: a transfer nobody has decided is voided with it; one on the books stays (the route says why). */
async function unpair(r: BankRow) {
  await saving.run(r.id, async () => {
    try {
      const res = await $fetch<{ voided?: boolean }>("/api/org/bank/matches/transfer", { method: "DELETE", query: { orgId: selectedOrgId.value, transactionId: r.id } });
      toast.success(res.voided ? "Pair undone and its transfer withdrawn" : "Pair undone");
      await changed();
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}

// ── Whose payment (§12) ──────────────────────────────────────────────────────
// Suggested from the names on payments, confirmed by a person, saved on the row.
const partyOpen = ref(false);
const partyRow = ref<BankRow | null>(null);
function chooseParty(r: BankRow) {
  partyRow.value = r;
  partyOpen.value = true;
}
async function setParty(r: BankRow, p: { kind: "unit" | "vendor"; id: string; label: string } | null) {
  await saving.run(r.id, async () => {
    try {
      await $fetch(`/api/org/bank/transactions/${encodeURIComponent(r.id)}/party`, { method: "POST", body: { orgId: selectedOrgId.value, ...(p ? { [p.kind]: p.id } : {}) } });
      toast.success(p ? `Saved as ${p.label}` : "Unit or vendor cleared");
      await changed();
    } catch (e) {
      toast.error(errorOf(e));
    }
  }, { button: p?.id });
}
// ── Record as Payment, and payouts (spec-payments-desk §7) ───────────────────
const recordOpen = ref(false);
const recordPrefill = ref<RecordPrefill | null>(null);
const canRecordRow = (r: BankRow) => !r.beforeStart && r.match_kind === "none" && !r.pending && !r.removed_at && (r.amount ?? 0) > 0 && r.party?.kind === "unit";
/** Money in that nobody has put a name on (spec-payments-desk §18.1). */
const canRecordUnnamed = (r: BankRow) => !r.beforeStart && r.match_kind === "none" && !r.pending && !r.removed_at && (r.amount ?? 0) > 0 && !r.party;
function recordAsUnidentified(r: BankRow) {
  recordPrefill.value = {
    unidentified: true,
    amount: r.amount ?? 0,
    receivedOn: r.date ?? undefined,
    method: methodFromRow(r),
    reference: checkNumberFromRow(r),
    bankRow: { id: r.id },
  };
  recordOpen.value = true;
}
function recordAsPayment(r: BankRow) {
  recordPrefill.value = {
    unitId: r.party!.id,
    amount: r.amount ?? 0,
    receivedOn: r.date ?? undefined,
    method: methodFromRow(r),
    reference: checkNumberFromRow(r),
    bankRow: { id: r.id },
  };
  recordOpen.value = true;
}
// ── Record as Expense (docs/plan-finance-dashboard.md §4a.3) ──
const expenseOpen = ref(false);
const expenseRow = ref<BankRow | null>(null);
/** Money out of a feed row that nobody has matched; rows before the books start are Past Years'. */
const canRecordExpense = (r: BankRow) => !r.beforeStart && r.match_kind === "none" && !r.pending && !r.removed_at && (r.amount ?? 0) < 0;
function recordAsExpense(r: BankRow) {
  expenseRow.value = r;
  expenseOpen.value = true;
}
// ── Record for a Loan (docs/plan-loan-tracking.md §4.5) ──
const loanOpen = ref(false);
const loanRow = ref<BankRow | null>(null);
/** §6.2 D7: admins and the Treasurer change a loan. */
const canChangeLoans = computed(() => isAdminOfCurrentDomain.value || can("money:bill"));
const canRecordLoan = (r: BankRow) => hasLoans.value && canChangeLoans.value && !r.beforeStart && r.match_kind === "none" && !r.pending && !r.removed_at && !!r.amount;
function recordForLoan(r: BankRow) {
  loanRow.value = r;
  loanOpen.value = true;
}
async function undoLoan(r: BankRow) {
  await saving.run(r.id, async () => {
    try {
      await $fetch(`/api/org/bank/transactions/${encodeURIComponent(r.id)}/record-loan`, { method: "DELETE", query: { orgId: selectedOrgId.value } });
      toast.success("Loan entry undone");
      await changed();
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
/** Unmatch only: a payment recorded from the row stays, with its own Reverse. */
async function undoMatch(r: BankRow) {
  await saving.run(r.id, async () => {
    try {
      await $fetch(`/api/org/bank/matches/${r.match_kind === "payout" ? "payout" : "deposit"}`, { method: "DELETE", query: { orgId: selectedOrgId.value, transactionId: r.id } });
      toast.success("Match undone");
      if (r.match_kind === "payout") payoutsVersion.value += 1;
      else await changed();
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
const { open: openPayout } = useAppSlideOver("payout");
const payoutsVersion = usePayoutsVersion();
// A match or an undo anywhere (this page or a payout's record) reads the feed again.
watch(payoutsVersion, () => changed());

/** The row menu has something to offer. An older match before the start can still be undone. */
const hasMatchAction = (r: BankRow) =>
  (((r.match_kind === "none" && !r.beforeStart) || r.match_kind === "ignored") && !r.removed_at) || ["transfer", "expense", "deposit", "payout"].includes(r.match_kind ?? "") || (r.match_kind === "loan" && canChangeLoans.value);
const hasPartyAction = (r: BankRow) => r.party !== undefined && (!r.removed_at || !!r.party);

/** Phone (2.8): rows not yet matched among those loaded; the feed pages, so "latest N" while more remain. */
const unmatchedLoaded = computed(() => rows.value.filter((r) => r.match_kind === "none" && !r.removed_at && !r.beforeStart).length);
const amountText = (r: BankRow) => `${(r.amount ?? 0) < 0 ? "−" : "+"}${money(Math.abs(r.amount ?? 0))}`;
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Bank" description="What the bank says, next to your funds. Matches are proposed, and nothing is reconciled until a person confirms it.">
        <template #actions>
          <GuidePanel screen="bank" />
          <template v-if="isAdminOfCurrentDomain && !off">
            <AppButton as-child variant="outline" size="sm"><NuxtLink :to="buildOrgPath('/admin/settings/bank')"><Icon name="lucide:settings" class="w-4 h-4 mr-1.5" /> Bank Accounts</NuxtLink></AppButton>
          </template>
        </template>
      </AppPageHeader>

      <!-- What to move between the community's own bank accounts (spec-fund-routing §6). -->
      <SweepCard v-if="selectedOrgId && !off && !pending" :org-id="selectedOrgId" :version="version" @moved="changed()" />

      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the bank" /></div>
      <div v-else-if="off" class="ios-card" data-testid="bank-off">
        <AppEmptyState icon="lucide:landmark" :title="OFF_TEXT[off].title" :description="OFF_TEXT[off].body" size="sm" />
      </div>
      <div v-else-if="error" class="ios-card">
        <AppEmptyState icon="lucide:landmark" title="The bank isn't available" :description="errorOf(error)" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
        </AppEmptyState>
      </div>

      <AppDeskOnly v-else-if="phone" label="Match transactions on a computer" hint="Open Bank on a computer to match and confirm rows." data-testid="bank-phone">
        <AppGroupedList :as="accounts.length ? 'dl' : 'div'" :empty="!accounts.length" empty-icon="lucide:landmark" empty-title="No bank connected" empty-description="An admin connects a bank under Setup, then Bank accounts.">
          <AppGroupedField v-for="a in accounts" :key="a.id" :label="accountLabel(a)" strong :data-account="a.id">
            <!-- allow-bare-empty: one account's balance value, the same copy as its desk card, not a page empty state -->
            <template v-if="a.balance_current == null">No balance yet</template>
            <BankBalanceAmount v-else :amount="a.balance_current" />
          </AppGroupedField>
        </AppGroupedList>
        <AppGroupedList as="dl">
          <AppGroupedField :label="hasMore ? `Not matched, latest ${rows.length}` : 'Not matched'" data-testid="bank-phone-unmatched">
            <span class="tabular-nums">{{ feedLoading && !rows.length ? "…" : unmatchedLoaded }}</span>
          </AppGroupedField>
        </AppGroupedList>
        <BankReadyToRecord v-if="selectedOrgId" :org-id="selectedOrgId" :version="version" :can-act="canAct" @record="recordAsPayment" />
        <BankPayoutsToConfirm v-if="selectedOrgId" :org-id="selectedOrgId" />
      </AppDeskOnly>

      <template v-else>
        <section class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="bank-accounts-title">
          <h2 id="bank-accounts-title" class="type-card t-text">Accounts</h2>
          <AppEmptyState v-if="!accounts.length" icon="lucide:landmark" title="No bank connected" description="An admin connects a bank under Setup, then Bank accounts." size="sm" />
          <ul v-else class="grid gap-3 sm:grid-cols-2" data-testid="bank-account-cards">
            <li v-for="a in accounts" :key="a.id" class="rounded-xl border p-3 space-y-1" :data-account="a.id">
              <p class="text-sm font-medium t-text">{{ accountLabel(a) }}<span v-if="a.status === 'hidden'" class="ml-2 text-xs t-text-muted">Hidden</span></p>
              <p class="text-lg font-semibold tabular-nums t-text"><template v-if="a.balance_current == null">No balance yet</template><BankBalanceAmount v-else :amount="a.balance_current" /></p>
              <p class="text-xs t-text-muted">{{ a.fundName ?? "Operating" }}<template v-if="a.balance_at"> · as of {{ fdate(a.balance_at) }}</template></p>
              <svg v-if="sparkline(a)" viewBox="0 0 100 24" class="h-6 w-full t-text-muted" preserveAspectRatio="none" role="img" :aria-label="`30-day balance trend for ${accountLabel(a)}`">
                <polyline :points="sparkline(a)" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" />
              </svg>
            </li>
          </ul>
          <ul v-if="fundLines.length" class="space-y-1 text-sm t-text" data-testid="bank-fund-vs-bank">
            <li v-for="l in fundLines" :key="l.id" class="tabular-nums">
              {{ l.fund.fundName ?? "Fund" }} fund <BankBalanceAmount :amount="l.fund.fund" />
              <template v-for="a in l.held" :key="a.id"> · {{ a.name ?? "Account" }} <BankBalanceAmount :amount="a.balance_current" /></template>
              <template v-if="l.still"> · {{ money(l.still.amount) }} is still in {{ l.still.fromName ?? "Operating" }}</template>
            </li>
          </ul>
          <p v-if="data?.unidentified" class="text-sm t-text-muted tabular-nums" data-testid="bank-unidentified">
            Unidentified {{ money(data.unidentified.amount) }}: received, not yet named, so it is in no fund.
          </p>
          <p v-if="data?.underReview" class="text-sm t-text-muted tabular-nums" data-testid="bank-opening-under-review">
            Opening balance under review {{ money(data.underReview.amount) }}: part of the bank balance not yet in a fund.
          </p>
        </section>

        <BankMatches v-if="selectedOrgId" :org-id="selectedOrgId" :version="version" @changed="changed" />

        <section class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="bank-feed-title" data-testid="bank-feed">
          <h2 id="bank-feed-title" class="type-card t-text">Feed</h2>
          <div class="grid gap-3 sm:grid-cols-4">
            <div class="space-y-1">
              <Label for="bank-f-account">Account</Label>
              <select id="bank-f-account" v-model="filter.account" class="w-full px-3 py-2 border rounded-md bg-background">
                <option value="">All accounts</option>
                <option v-for="a in accounts.filter((x) => x.status === 'active')" :key="a.id" :value="a.id">{{ accountLabel(a) }}</option>
              </select>
            </div>
            <div class="space-y-1">
              <Label for="bank-f-kind">Match</Label>
              <select id="bank-f-kind" v-model="filter.match_kind" class="w-full px-3 py-2 border rounded-md bg-background">
                <option value="">Any</option>
                <option v-for="(label, k) in MATCH_LABEL" :key="k" :value="k">{{ label }}</option>
              </select>
            </div>
            <div class="space-y-1"><Label for="bank-f-from">From</Label><DateInput id="bank-f-from" v-model="filter.from" /></div>
            <div class="space-y-1"><Label for="bank-f-to">To</Label><DateInput id="bank-f-to" v-model="filter.to" /></div>
          </div>

          <div v-if="canAsk && !feedError" class="flex flex-wrap items-center gap-2" data-testid="ask-payees">
            <AppButton size="sm" variant="outline" :saving="saving.is('ask-payees')" saving-label="Asking…" :disabled="saving.is('ask-payees')" data-testid="ask-payees-button" @click="askAboutPayees">
              <Icon name="lucide:sparkles" class="w-4 h-4 mr-1.5" /> Ask About These Payees
            </AppButton>
            <AiSpendMark />
            <span class="text-xs t-text-muted">Suggests a category for payees you haven't recorded before, from their names alone.</span>
          </div>
          <p v-if="askError" role="alert" class="text-sm text-destructive" data-testid="ask-payees-error">{{ askError }}</p>
          <BankPayeeGroups v-if="!feedError && queueGroups.length" :groups="queueGroups" :saving="saving" :can-act="canAct" @confirm="confirmGroups" />
          <p v-if="feedError" role="alert" class="text-sm text-destructive">{{ feedError }}</p>
          <AppEmptyState v-else-if="!rows.length && !feedLoading" icon="lucide:list" title="No rows" description="Nothing in the feed matches these filters yet." size="sm" />
          <ul v-else class="divide-y rounded-xl border" data-testid="bank-feed-rows">
            <li v-for="r in rows" :key="r.id" class="flex items-start gap-3 p-3" :data-row="r.id">
              <div class="min-w-0 flex-1 space-y-0.5">
                <p class="text-sm font-medium t-text truncate">{{ r.merchant ?? r.name ?? "Transaction" }}</p>
                <p class="text-xs t-text-muted">
                  {{ fdate(r.date) }} · {{ r.accountName }}
                  <template v-if="r.pending"> · Pending</template>
                  <template v-if="r.beforeStart"> · <span data-testid="bank-row-before-start">Before your start date</span></template>
                  <template v-if="r.removed_at"> · No longer at the bank</template>
                  <template v-if="r.recorded"> · <span class="t-text" data-testid="bank-row-recorded">Recorded · {{ r.recorded.name }}<template v-if="r.recorded.unit"> · {{ r.recorded.unit }}</template></span></template>
                  <template v-else-if="r.match_kind && r.match_kind !== 'none'"> · {{ MATCH_LABEL[r.match_kind] }}</template>
                  <template v-if="r.party"> · <span class="t-text" data-testid="bank-row-party">{{ r.party.label }}</span></template>
                </p>
                <p v-if="suggestionText(r)" class="text-xs t-text-muted" data-testid="bank-row-learned">{{ suggestionText(r) }}</p>
                <p v-if="r.suggestions?.length" class="flex flex-wrap items-center gap-2 text-xs t-text-muted" data-testid="bank-row-suggestions">
                  <span>{{ r.suggestions.length > 1 ? "Which one?" : "Suggested:" }}</span>
                  <template v-if="canAct">
                    <AppButton v-for="p in r.suggestions" :key="p.id" size="xs" variant="outline" :saving="saving.is(r.id, p.id)" :disabled="saving.is(r.id)" @click="setParty(r, p)"><Icon name="lucide:check" /> {{ p.label }}</AppButton>
                  </template>
                  <span v-else>{{ r.suggestions.map((p) => p.label).join(", ") }}</span>
                </p>
              </div>
              <p class="text-sm font-medium tabular-nums t-text" :class="(r.amount ?? 0) > 0 ? 'text-success' : ''">{{ amountText(r) }}</p>
              <DropdownMenu v-if="canAct && (hasMatchAction(r) || hasPartyAction(r))">
                <DropdownMenuTrigger as-child>
                  <AppButton variant="ghost" size="icon-sm" aria-label="More actions for this row" :aria-busy="saving.is(r.id) || undefined" :disabled="saving.is(r.id)"><Icon name="lucide:ellipsis" /></AppButton>
                </DropdownMenuTrigger>
                <AppDropdownMenuContent align="end">
                  <DropdownMenuItem v-if="canRecordRow(r)" @select="recordAsPayment(r)"><Icon name="lucide:receipt" class="w-4 h-4 mr-2" /> Record as Payment</DropdownMenuItem>
                  <DropdownMenuItem v-if="canRecordExpense(r)" @select="recordAsExpense(r)"><Icon name="lucide:receipt-text" class="w-4 h-4 mr-2" /> Record as Expense</DropdownMenuItem>
                  <DropdownMenuItem v-if="canRecordUnnamed(r)" @select="recordAsUnidentified(r)"><Icon name="lucide:circle-help" class="w-4 h-4 mr-2" /> Record as Unidentified</DropdownMenuItem>
                  <DropdownMenuItem v-if="canRecordLoan(r)" data-testid="bank-row-record-loan" @select="recordForLoan(r)"><Icon name="lucide:landmark" class="w-4 h-4 mr-2" /> Record for a Loan</DropdownMenuItem>
                  <DropdownMenuItem v-if="r.match_kind === 'payout' && r.payout" @select="openPayout(r.payout)"><Icon name="lucide:banknote" class="w-4 h-4 mr-2" /> View Payout</DropdownMenuItem>
                  <template v-if="hasPartyAction(r)">
                    <DropdownMenuItem v-if="!r.removed_at" @select="chooseParty(r)"><Icon name="lucide:tag" class="w-4 h-4 mr-2" /> {{ r.party ? "Change Unit or Vendor" : "Choose Unit or Vendor" }}</DropdownMenuItem>
                    <DropdownMenuItem v-if="r.party" @select="setParty(r, null)"><Icon name="lucide:x" class="w-4 h-4 mr-2" /> Clear Unit or Vendor</DropdownMenuItem>
                  </template>
                  <template v-if="hasMatchAction(r)">
                    <DropdownMenuItem v-if="r.match_kind === 'none'" @select="setKind(r, 'ignored')"><Icon name="lucide:eye-off" class="w-4 h-4 mr-2" /> Ignore</DropdownMenuItem>
                    <DropdownMenuItem v-else-if="r.match_kind === 'deposit' || r.match_kind === 'payout'" @select="undoMatch(r)"><Icon name="lucide:undo-2" class="w-4 h-4 mr-2" /> Undo Match</DropdownMenuItem>
                    <DropdownMenuItem v-else-if="r.match_kind === 'transfer'" @select="unpair(r)"><Icon name="lucide:undo-2" class="w-4 h-4 mr-2" /> Undo the pair</DropdownMenuItem>
                    <DropdownMenuItem v-else-if="r.match_kind === 'expense'" @select="setKind(r, 'none')"><Icon name="lucide:unlink" class="w-4 h-4 mr-2" /> Unlink the expense</DropdownMenuItem>
                    <DropdownMenuItem v-else-if="r.match_kind === 'loan'" @select="undoLoan(r)"><Icon name="lucide:undo-2" class="w-4 h-4 mr-2" /> Undo Loan Entry</DropdownMenuItem>
                    <DropdownMenuItem v-else @select="setKind(r, 'none')"><Icon name="lucide:undo-2" class="w-4 h-4 mr-2" /> Put back</DropdownMenuItem>
                  </template>
                </AppDropdownMenuContent>
              </DropdownMenu>
            </li>
          </ul>
          <div v-if="feedLoading" class="py-4 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the feed" /></div>
          <div v-else-if="hasMore" class="flex justify-center"><AppButton variant="outline" size="sm" @click="more">Show More</AppButton></div>
        </section>

        <BankPaymentNames v-if="selectedOrgId" :org-id="selectedOrgId" :version="version" @changed="loadFeed(true, true)" />
        <BankPartySheet v-if="selectedOrgId" v-model:open="partyOpen" :org-id="selectedOrgId" :row="partyRow" @done="changed" />
      </template>
      <BankRecordExpenseSheet v-if="selectedOrgId && canAct" v-model:open="expenseOpen" :org-id="selectedOrgId" :row="expenseRow" @done="changed" />
      <BankRecordLoanSheet v-if="selectedOrgId && canAct && hasLoans" v-model:open="loanOpen" :org-id="selectedOrgId" :row="loanRow" @done="changed" />
      <ReceivablesRecordPaymentSheet v-if="selectedOrgId && canAct" v-model:open="recordOpen" :org-id="selectedOrgId" :prefill="recordPrefill" @recorded="changed" />
    </PageContainer>
  </div>
</template>
