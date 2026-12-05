<!--
  BankFeed — Money hub › Bank (docs/spec-bank-accounts.md §6): the accounts
  with their balance and 30-day trend, each fund against the bank, the
  matches to confirm and the feed with filters. Admins and board seats read it
  (money:read); acting on a row is `money:enter`, and the routes decide again.
  Before the bank schema is applied (or below Track) it says so calmly.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import {
  OFF_TEXT, accountLabel, bankOff, errorOf, fdate, money,
  type AccountsAnswer, type BankAccount, type BankRow,
} from "./bank";

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const { isAdminOfCurrentDomain } = useCurrentDomainAccess();
const { can } = useCapabilities();
const canAct = computed(() => isAdminOfCurrentDomain.value || can("money:enter"));

/** Bumped after a write so the matches and the feed read again. */
const version = ref(0);
const changed = () => {
  version.value += 1;
  void refreshAll();
};

interface Due { from: string; fromName: string | null; to: string; toName: string | null; amount: number }
interface Loaded { off: "schema" | "level" | null; accounts: BankAccount[]; fundVsBank: NonNullable<AccountsAnswer["fundVsBank"]>; dues: Due[] }
const { data, status, error, refresh } = await useAsyncData<Loaded>(
  () => `bank-hub-${selectedOrgId.value}`,
  async () => {
    const empty: Loaded = { off: null, accounts: [], fundVsBank: [], dues: [] };
    if (!selectedOrgId.value) return empty;
    try {
      const r = await $fetch<AccountsAnswer>("/api/org/bank/accounts", { query: { orgId: selectedOrgId.value } });
      const funds = await $fetch<{ dueToFunds?: Due[] }>("/api/org/funds", { query: { orgId: selectedOrgId.value } }).catch(() => ({ dueToFunds: [] as Due[] }));
      return { off: null, accounts: (r.accounts as BankAccount[]) ?? [], fundVsBank: r.fundVsBank ?? [], dues: funds.dueToFunds ?? [] };
    } catch (e) {
      const off = bankOff(e);
      if (off) return { ...empty, off };
      throw e;
    }
  },
  { server: false, watch: [selectedOrgId], default: () => ({ off: null, accounts: [], fundVsBank: [], dues: [] }) },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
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
const MATCH_LABEL: Record<string, string> = { none: "Not matched", deposit: "Deposit", transfer: "Transfer", expense: "Expense", ignored: "Ignored" };
const rows = ref<Array<BankRow & { accountName: string | null }>>([]);
const hasMore = ref(false);
const page = ref(1);
const feedLoading = ref(false);
const feedError = ref("");

async function loadFeed(reset: boolean) {
  if (!selectedOrgId.value || off.value) return;
  if (reset) page.value = 1;
  feedLoading.value = true;
  feedError.value = "";
  try {
    const r = await $fetch<{ transactions: Array<BankRow & { accountName: string | null }>; hasMore: boolean }>("/api/org/bank/transactions", {
      query: { orgId: selectedOrgId.value, page: page.value, limit: 25, ...Object.fromEntries(Object.entries(filter).filter(([, v]) => v)) },
    });
    rows.value = reset ? r.transactions : [...rows.value, ...r.transactions];
    hasMore.value = r.hasMore;
  } catch (e) {
    feedError.value = errorOf(e);
  } finally {
    feedLoading.value = false;
  }
}
const more = () => {
  page.value += 1;
  return loadFeed(false);
};
async function refreshAll() {
  await refresh();
  await loadFeed(true);
}
watch(() => [filter.account, filter.match_kind, filter.from, filter.to], () => void loadFeed(true));
watch(off, (o) => { if (o === null) void loadFeed(true); }, { immediate: true });

async function setKind(r: BankRow, kind: "ignored" | "none") {
  try {
    await $fetch(`/api/org/bank/transactions/${encodeURIComponent(r.id)}`, { method: "PATCH", body: { orgId: selectedOrgId.value, match_kind: kind } });
    toast.success(kind === "ignored" ? "Row ignored" : "Row put back");
    changed();
  } catch (e) {
    toast.error(errorOf(e));
  }
}
/** Undo a confirmed transfer pair: a transfer nobody has decided is voided with it; one on the books stays (the route says why). */
async function unpair(r: BankRow) {
  try {
    const res = await $fetch<{ voided?: boolean }>("/api/org/bank/matches/transfer", { method: "DELETE", query: { orgId: selectedOrgId.value, transactionId: r.id } });
    toast.success(res.voided ? "Pair undone and its transfer withdrawn" : "Pair undone");
    changed();
  } catch (e) {
    toast.error(errorOf(e));
  }
}
const amountText = (r: BankRow) => `${(r.amount ?? 0) < 0 ? "−" : "+"}${money(Math.abs(r.amount ?? 0))}`;
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Bank" description="What the bank says, next to your funds. Matches are proposed, and nothing is reconciled until a person confirms it.">
        <template v-if="isAdminOfCurrentDomain && !off" #actions>
          <AppButton as-child variant="outline" size="sm"><NuxtLink :to="buildOrgPath('/admin/settings/bank')"><Icon name="lucide:settings" class="w-4 h-4 mr-1.5" /> Bank Accounts</NuxtLink></AppButton>
        </template>
      </AppPageHeader>

      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the bank" /></div>
      <div v-else-if="off" class="ios-card" data-testid="bank-off">
        <AppEmptyState icon="lucide:landmark" :title="OFF_TEXT[off].title" :description="OFF_TEXT[off].body" size="sm" />
      </div>
      <div v-else-if="error" class="ios-card">
        <AppEmptyState icon="lucide:landmark" title="The bank isn't available" :description="errorOf(error)" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
        </AppEmptyState>
      </div>

      <template v-else>
        <section class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="bank-accounts-title">
          <h2 id="bank-accounts-title" class="type-card t-text">Accounts</h2>
          <AppEmptyState v-if="!accounts.length" icon="lucide:landmark" title="No bank connected" description="An admin connects a bank under Setup, then Bank accounts." size="sm" />
          <ul v-else class="grid gap-3 sm:grid-cols-2" data-testid="bank-account-cards">
            <li v-for="a in accounts" :key="a.id" class="rounded-xl border p-3 space-y-1" :data-account="a.id">
              <p class="text-sm font-medium t-text">{{ accountLabel(a) }}<span v-if="a.status === 'hidden'" class="ml-2 text-xs t-text-muted">Hidden</span></p>
              <p class="text-lg font-semibold tabular-nums t-text">{{ a.balance_current == null ? "No balance yet" : money(a.balance_current) }}</p>
              <p class="text-xs t-text-muted">{{ a.fundName ?? "Operating" }}<template v-if="a.balance_at"> · as of {{ fdate(a.balance_at) }}</template></p>
              <svg v-if="sparkline(a)" viewBox="0 0 100 24" class="h-6 w-full t-text-muted" preserveAspectRatio="none" role="img" :aria-label="`30-day balance trend for ${accountLabel(a)}`">
                <polyline :points="sparkline(a)" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" />
              </svg>
            </li>
          </ul>
          <ul v-if="fundLines.length" class="space-y-1 text-sm t-text" data-testid="bank-fund-vs-bank">
            <li v-for="l in fundLines" :key="l.id" class="tabular-nums">
              {{ l.fund.fundName ?? "Fund" }} fund {{ money(l.fund.fund) }}
              <template v-for="a in l.held" :key="a.id"> · {{ a.name ?? "Account" }} {{ money(a.balance_current ?? 0) }}</template>
              <template v-if="l.still"> · {{ money(l.still.amount) }} is still in {{ l.still.fromName ?? "Operating" }}</template>
            </li>
          </ul>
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

          <p v-if="feedError" role="alert" class="text-sm text-destructive">{{ feedError }}</p>
          <AppEmptyState v-else-if="!rows.length && !feedLoading" icon="lucide:list" title="No rows" description="Nothing in the feed matches these filters yet." size="sm" />
          <ul v-else class="divide-y rounded-xl border" data-testid="bank-feed-rows">
            <li v-for="r in rows" :key="r.id" class="flex items-start gap-3 p-3" :data-row="r.id">
              <div class="min-w-0 flex-1 space-y-0.5">
                <p class="text-sm font-medium t-text truncate">{{ r.merchant ?? r.name ?? "Transaction" }}</p>
                <p class="text-xs t-text-muted">
                  {{ fdate(r.date) }} · {{ r.accountName }}
                  <template v-if="r.pending"> · Pending</template>
                  <template v-if="r.removed_at"> · No longer at the bank</template>
                  <template v-if="r.match_kind && r.match_kind !== 'none'"> · {{ MATCH_LABEL[r.match_kind] }}</template>
                </p>
              </div>
              <p class="text-sm font-medium tabular-nums t-text" :class="(r.amount ?? 0) > 0 ? 'text-success' : ''">{{ amountText(r) }}</p>
              <DropdownMenu v-if="canAct && (((r.match_kind === 'none' || r.match_kind === 'ignored') && !r.removed_at) || r.match_kind === 'transfer' || r.match_kind === 'expense')">
                <DropdownMenuTrigger as-child>
                  <AppButton variant="ghost" size="icon-sm" aria-label="More actions for this row"><Icon name="lucide:ellipsis" /></AppButton>
                </DropdownMenuTrigger>
                <AppDropdownMenuContent align="end">
                  <DropdownMenuItem v-if="r.match_kind === 'none'" @select="setKind(r, 'ignored')"><Icon name="lucide:eye-off" class="w-4 h-4 mr-2" /> Ignore</DropdownMenuItem>
                  <DropdownMenuItem v-else-if="r.match_kind === 'transfer'" @select="unpair(r)"><Icon name="lucide:undo-2" class="w-4 h-4 mr-2" /> Undo the pair</DropdownMenuItem>
                  <DropdownMenuItem v-else-if="r.match_kind === 'expense'" @select="setKind(r, 'none')"><Icon name="lucide:unlink" class="w-4 h-4 mr-2" /> Unlink the expense</DropdownMenuItem>
                  <DropdownMenuItem v-else @select="setKind(r, 'none')"><Icon name="lucide:undo-2" class="w-4 h-4 mr-2" /> Put back</DropdownMenuItem>
                </AppDropdownMenuContent>
              </DropdownMenu>
            </li>
          </ul>
          <div v-if="feedLoading" class="py-4 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the feed" /></div>
          <div v-else-if="hasMore" class="flex justify-center"><AppButton variant="outline" size="sm" @click="more">Show More</AppButton></div>
        </section>
      </template>
    </PageContainer>
  </div>
</template>
