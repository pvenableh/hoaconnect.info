<!--
  BankSettings — Setup › Bank accounts (docs/spec-bank-accounts.md §6): admins only.

  A card per connection, with its accounts: which fund each holds, whether
  owners see its balance, whether online payments land in it, and hide.
  Connect opens the provider's own window: Stripe's (spec-bank-feed-stripe §7),
  else Plaid's Link. Either script is fetched only when someone connects a real
  bank; the demo community and a server without keys connect the sample bank,
  which reads no network.

  Before the bank schema is applied (or below the Track level) the routes say
  so, and the page says it calmly: no error wall, nothing to click.

  Past statements (PastBooksStatementAccounts, docs/spec-past-books.md §2) sit
  below, whatever the feed's state: they need payments or funds, not the bank
  feed. A linked account whose last four match an account kept from statements
  offers This Is the Account I Uploaded.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import {
  LINK_STORE_KEY, OFF_TEXT, accountLabel, bankOff, errorOf, fdate, loadPlaidLink, newClientKey, openStripeBankWindow, reasonOf,
  updatedAgo,
  type AccountsAnswer, type BankAccount, type BankConnection, type PlaidLinkConfig, type StoredLink,
} from "./bank";
import type { PastAccount, PastAccountsAnswer } from "~/components/PastBooks/past-books";

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const { confirm } = useConfirm();
const phone = usePhoneLayout();

interface Loaded { off: "schema" | "level" | null; connections: BankConnection[]; accounts: BankAccount[]; sampleBank?: boolean }
const { data, status, error, refresh } = await useAsyncData<Loaded>(
  () => `bank-settings-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return { off: null, connections: [], accounts: [] };
    try {
      const r = await $fetch<AccountsAnswer>("/api/org/bank/accounts", { query: { orgId: selectedOrgId.value } });
      return { off: null, connections: r.connections ?? [], accounts: (r.accounts as BankAccount[]) ?? [], sampleBank: r.sampleBank === true };
    } catch (e) {
      const off = bankOff(e);
      if (off) return { off, connections: [], accounts: [] };
      throw e;
    }
  },
  { server: false, watch: [selectedOrgId], default: () => ({ off: null, connections: [], accounts: [] }) },
);
// Only the first read: a reread after a switch must not swap the page for a spinner.
const pending = useFirstLoad(
  computed(() => status.value === "idle" || status.value === "pending"),
  () => selectedOrgId.value,
);
/** The server says Connect adds the sample bank (the demo community, or no Plaid keys): the org payload has no `is_demo`. */
const offersSampleBank = computed(() => data.value?.sampleBank === true);
const off = computed(() => data.value?.off ?? null);
const connections = computed(() => data.value?.connections ?? []);
const accountsOf = (c: BankConnection) => (data.value?.accounts ?? []).filter((a) => a.connection === c.id);
/** "Savings ••1234" for each account that stopped, when the rest of the bank still syncs. */
const stoppedNames = (c: BankConnection) =>
  c.status === "active" ? accountsOf(c).filter((a) => c.stopped?.includes(a.id)).map(accountLabel) : [];
const andList = new Intl.ListFormat("en-US");
const orphans = computed(() => (data.value?.accounts ?? []).filter((a) => !a.connection || !connections.value.some((c) => c.id === a.connection)));

const STATUS: Record<string, { label: string; cls: string }> = {
  active: { label: "Connected", cls: "bg-success/15 text-success" },
  failing: { label: "Needs reconnecting", cls: "bg-warning/15 text-warning" },
  paused: { label: "Paused", cls: "t-bg-subtle t-text-muted" },
};

/** While a new link has no rows yet, reread now and then; the webhook brings them. */
const POLL_MS = 5_000;
const POLL_TIMES = 24;
let poll: ReturnType<typeof setInterval> | null = null;
const stopPoll = () => {
  if (poll) clearInterval(poll);
  poll = null;
};
watch(
  () => connections.value.some((c) => c.awaiting_rows && c.status === "active"),
  (waiting) => {
    stopPoll();
    if (!waiting || !import.meta.client) return;
    let left = POLL_TIMES;
    poll = setInterval(() => {
      if (--left <= 0) stopPoll();
      void refresh();
    }, POLL_MS);
  },
  { immediate: true },
);
onBeforeUnmount(stopPoll);

const updatedText = (c: BankConnection) =>
  c.awaiting_rows && c.status === "active" ? "Getting your transactions…" : c.last_synced_at ? updatedAgo(c.last_synced_at) : "Not synced yet";

// ── Connect ──────────────────────────────────────────────────────────────────
// "connect", a connection's id or an account's id. Account ids carry the change as the choice.
const saving = useSaving({ rows: true });
const connectError = ref("");

async function addConnection(body: Record<string, unknown>): Promise<void> {
  const r = await $fetch<{ syncError?: string }>("/api/org/bank/connections", { method: "POST", body: { orgId: selectedOrgId.value, ...body } });
  toast.success(r.syncError ? "Bank connected. The first sync didn't finish; use Sync Now to try again." : "Bank connected");
  await refresh();
}

interface LinkAnswer { demo: boolean; provider?: "stripe_fc" | "plaid"; linkToken?: string; clientSecret?: string; testMode?: boolean }
const linkAnswer = (connectionId?: string) =>
  $fetch<LinkAnswer>("/api/org/bank/link-token", { method: "POST", body: { orgId: selectedOrgId.value, ...(connectionId ? { connectionId } : {}) } });
const stripeSession = (t: LinkAnswer) => openStripeBankWindow(stripePublicKeyFor(t.testMode === true), t.clientSecret!);

async function connect() {
  if (!selectedOrgId.value) return;
  await saving.run("connect", async () => {
    connectError.value = "";
    try {
      const t = await linkAnswer();
      const clientKey = newClientKey();
      if (t.provider === "stripe_fc" && t.clientSecret) {
        const sessionId = await stripeSession(t);
        if (sessionId) await addConnection({ sessionId, clientKey });
        return;
      }
      if (t.demo || !t.linkToken) {
        await addConnection({ demo: true, clientKey });
        return;
      }
      const stored: StoredLink = { orgId: selectedOrgId.value, linkToken: t.linkToken, returnTo: buildOrgPath("/admin/settings/bank"), clientKey };
      sessionStorage.setItem(LINK_STORE_KEY, JSON.stringify(stored));
      const Plaid = await loadPlaidLink();
      const config: PlaidLinkConfig = {
        token: t.linkToken,
        onSuccess: async (publicToken, metadata) => {
          sessionStorage.removeItem(LINK_STORE_KEY);
          await saving.run("connect", async () => {
            try {
              await addConnection({ publicToken, clientKey, institutionName: metadata?.institution?.name ?? undefined });
            } catch (e) {
              connectError.value = errorOf(e);
            }
          });
        },
        onExit: () => sessionStorage.removeItem(LINK_STORE_KEY),
      };
      Plaid.create(config).open();
    } catch (e) {
      const o = bankOff(e);
      if (o) await refresh();
      else connectError.value = errorOf(e);
    }
  });
}

// ── Reconnect, sync, disconnect ────────────────────────────────────────────────

async function relink(c: BankConnection) {
  if (!selectedOrgId.value) return;
  await saving.run(c.id, async () => {
    try {
      const t = await linkAnswer(c.id);
      if (t.provider === "stripe_fc" && t.clientSecret) {
        const sessionId = await stripeSession(t);
        if (!sessionId) return;
        await addConnection({ sessionId, connectionId: c.id, clientKey: newClientKey() });
        return;
      }
      if (t.demo || !t.linkToken) {
        await sync(c);
        return;
      }
      const Plaid = await loadPlaidLink();
      Plaid.create({
        token: t.linkToken,
        onSuccess: async () => {
          await saving.run(c.id, () => sync(c), { button: "relink" });
        },
      }).open();
    } catch (e) {
      toast.error(errorOf(e));
    }
  }, { button: "relink" });
}

async function sync(c: BankConnection) {
  try {
    await $fetch(`/api/org/bank/connections/${encodeURIComponent(c.id)}/sync`, { method: "POST", body: { orgId: selectedOrgId.value } });
    toast.success("Bank synced");
    await refresh();
  } catch (e) {
    toast.error(reasonOf(e) === "sync_too_soon" ? "This bank was synced a moment ago. Try again in a few minutes." : errorOf(e));
  }
}
const syncNow = (c: BankConnection) => saving.run(c.id, () => sync(c));

async function disconnect(c: BankConnection) {
  const ok = await confirm({
    title: `Disconnect ${c.label ?? "this bank"}?`,
    body: "History stays. The bank stops sending new rows.",
    confirmLabel: "Disconnect",
    destructive: true,
  });
  if (!ok) return;
  await saving.run(c.id, async () => {
    try {
      await $fetch(`/api/org/bank/connections/${encodeURIComponent(c.id)}`, { method: "DELETE", query: { orgId: selectedOrgId.value } });
      toast.success("Bank disconnected");
      await refresh();
    } catch (e) {
      // The saved sign-in no longer opens, so there is nothing to disconnect with.
      if (reasonOf(e) === "provider_auth") await forget(c);
      else toast.error(errorOf(e));
    }
  });
}

async function forget(c: BankConnection) {
  const ok = await confirm({
    title: `Remove ${c.label ?? "this bank"} anyway?`,
    body: "We can no longer reach the bank to disconnect it. Removing it here keeps your history, but the bank may keep billing until its own access ends.",
    confirmLabel: "Remove",
    destructive: true,
  });
  if (!ok) return;
  try {
    await $fetch(`/api/org/bank/connections/${encodeURIComponent(c.id)}`, { method: "DELETE", query: { orgId: selectedOrgId.value, forget: true } });
    toast.success("Bank removed");
    await refresh();
  } catch (e) {
    toast.error(errorOf(e));
  }
}

// ── Past statements (spec-past-books §2) ─────────────────────────────────────
// Read on its own: it needs payments or funds, so a refusal just hides the part.
const { data: past, refresh: refreshPast } = await useAsyncData<PastAccountsAnswer | null>(
  () => `bank-settings-past-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return null;
    return await $fetch<PastAccountsAnswer>("/api/org/past-books/accounts", { query: { orgId: selectedOrgId.value } }).catch(() => null);
  },
  { server: false, watch: [selectedOrgId], default: () => null },
);
const pastChanged = () => Promise.all([refresh(), refreshPast()]);
/** The statement upload wizard, hosted here so a reload of the page never removes it. */
const uploadOpen = ref(false);

/** The account kept from statements that this linked account is, by its last four. */
function uploadedTwin(a: BankAccount): PastAccount | null {
  if (!past.value?.canUpload || !a.mask) return null;
  return past.value.accounts.find((p) => p.statements && p.mask === a.mask) ?? null;
}

async function linkUploaded(a: BankAccount, twin: PastAccount) {
  const ok = await confirm({
    title: "Is this the account you uploaded?",
    body: `The statements of ${accountLabel(twin)} move to ${accountLabel(a)}. Rows the bank feed already holds are kept once, and ${accountLabel(twin)} is removed.`,
    confirmLabel: "Move the Statements",
  });
  if (!ok) return;
  await saving.run(a.id, async () => {
    rowError.value = { ...rowError.value, [a.id]: "" };
    try {
      await $fetch(`/api/org/past-books/accounts/${encodeURIComponent(twin.id)}/same-as`, { method: "POST", body: { orgId: selectedOrgId.value, accountId: a.id } });
      toast.success("Statements moved");
      await pastChanged();
    } catch (e) {
      rowError.value = { ...rowError.value, [a.id]: errorOf(e) };
    }
  }, { button: "statements" });
}

// ── Accounts ─────────────────────────────────────────────────────────────────
const rowError = ref<Record<string, string>>({});

async function patchAccount(a: BankAccount, patch: Record<string, unknown>) {
  await saving.run(a.id, async () => {
    rowError.value = { ...rowError.value, [a.id]: "" };
    try {
      await $fetch(`/api/org/bank/accounts/${encodeURIComponent(a.id)}`, { method: "PATCH", body: { orgId: selectedOrgId.value, ...patch } });
      await refresh();
    } catch (e) {
      rowError.value = { ...rowError.value, [a.id]: errorOf(e) };
      await refresh();
    }
  }, { choice: patch });
}
/** The account as it will be: the change on its way shows until the reread lands. */
const shown = (a: BankAccount): BankAccount => ({ ...a, ...saving.choice<Partial<BankAccount>>(a.id, {}) });
const setFund = (a: BankAccount, fund: string) => patchAccount(a, { fund: fund || null });

// ── Payee assistant (docs/spec-bank-learner.md §8) ───────────────────────────
// Off unless the community turns it on. Only payee names are sent, never amounts or people.
type Assist = "off" | "ask" | "auto";
const ASSIST_ITEMS = [
  { value: "off", label: "Off" },
  { value: "ask", label: "Ask first" },
  { value: "auto", label: "Automatic" },
];
const ASSIST_HELP: Record<Assist, string> = {
  off: "The assistant never looks at your payees.",
  ask: "A button in the bank feed, \"Ask about these payees\", lets the assistant suggest a category for payees you haven't recorded before. You confirm every one.",
  auto: "After a sync or import brings payees you haven't recorded before, the assistant suggests a category for them on its own. You still confirm every one.",
};
const { data: assist, refresh: refreshAssist } = await useAsyncData<{ setting: Assist; cap: number } | null>(
  () => `bank-settings-assist-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return null;
    return await $fetch<{ setting: Assist; cap: number }>("/api/org/bank/learner-ai", { query: { orgId: selectedOrgId.value } }).catch(() => null);
  },
  { server: false, watch: [selectedOrgId], default: () => null },
);
const assistChoice = computed(() => saving.choice<{ setting?: Assist }>("assist", {}).setting ?? assist.value?.setting ?? "off");
const capInput = ref<string>("");
watch(() => assist.value?.cap, (c) => { capInput.value = c == null ? "" : String(c); }, { immediate: true });
const assistError = ref("");
async function saveAssist(patch: { setting?: Assist; cap?: number }) {
  await saving.run("assist", async () => {
    assistError.value = "";
    try {
      await $fetch("/api/org/bank/learner-ai", { method: "PATCH", body: { orgId: selectedOrgId.value, ...patch } });
      if (patch.cap !== undefined) toast.success("Saved");
    } catch (e) {
      assistError.value = errorOf(e);
    }
    await refreshAssist();
  }, { choice: patch });
}
const saveCap = () => {
  const n = Number(capInput.value);
  if (capInput.value.trim() === "" || !Number.isInteger(n) || n < 0) {
    assistError.value = "Use a whole number of credits, zero or more.";
    return;
  }
  return saveAssist({ cap: n });
};
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :back-to="buildOrgPath('/admin/settings')"
        back-label="Settings"
        title="Bank accounts"
        description="Connect your bank to see what it says next to your funds. Nothing is reconciled and nothing moves on its own: you confirm each match."
      >
        <template #actions>
          <GuidePanel screen="bank-setup" />
          <template v-if="!off && !error && selectedOrgId && !phone">
            <AppButton size="sm" :saving="saving.is('connect')" saving-label="Connecting…" data-testid="bank-connect" @click="connect">
              <Icon name="lucide:landmark" class="w-4 h-4 mr-1.5" />
              {{ offersSampleBank ? "Connect the Sample Bank" : "Connect a Bank" }}
            </AppButton>
          </template>
        </template>
      </AppPageHeader>

      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading bank accounts" /></div>
      <div v-else-if="off" class="ios-card" data-testid="bank-off">
        <AppEmptyState icon="lucide:landmark" :title="OFF_TEXT[off].title" :description="OFF_TEXT[off].body" size="sm" />
      </div>
      <div v-else-if="error" class="ios-card">
        <AppEmptyState icon="lucide:landmark" title="Bank accounts aren't available" :description="errorOf(error)" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
        </AppEmptyState>
      </div>

      <AppDeskOnly v-else-if="phone" label="Set up bank accounts on a computer" hint="Open Bank accounts on a computer to connect a bank or choose funds." data-testid="bank-settings-phone">
        <AppGroupedList v-if="!connections.length && !orphans.length" empty empty-icon="lucide:landmark" empty-title="No bank connected" />
        <section v-for="c in connections" :key="c.id" class="space-y-2" :data-connection="c.id">
          <h2 class="type-card t-text px-1">{{ c.label ?? "Bank" }}</h2>
          <AppGroupedList as="dl">
            <AppGroupedField label="Status" :value="STATUS[c.status ?? 'active']?.label ?? c.status" />
            <AppGroupedField label="Transactions" :value="updatedText(c)" />
            <AppGroupedField
              v-for="a in accountsOf(c)"
              :key="a.id"
              :label="accountLabel(a)"
              :value="stoppedNames(c).length && c.stopped?.includes(a.id) ? 'Stopped updating' : a.status === 'hidden' ? 'Hidden' : a.status === 'disconnected' ? 'Disconnected' : (a.fundName ?? 'Operating')"
              :data-account="a.id"
            />
          </AppGroupedList>
        </section>
        <p v-if="orphans.length" class="type-meta px-1">{{ orphans.length }} disconnected {{ orphans.length === 1 ? "account" : "accounts" }}; their history stays in the feed.</p>
      </AppDeskOnly>

      <template v-else>
        <p v-if="connectError" role="alert" class="text-sm text-destructive" data-testid="bank-connect-error">{{ connectError }}</p>

        <div v-if="!connections.length && !orphans.length" class="ios-card">
          <AppEmptyState
            icon="lucide:landmark"
            title="No bank connected"
            :description="offersSampleBank ? 'Connect the sample bank to see how a feed, matches and balances look. It reads no real bank.' : 'Connect your bank, then say which fund each account holds.'"
            size="sm"
          />
        </div>

        <section v-for="c in connections" :key="c.id" class="ios-card p-4 sm:p-6 space-y-4" :data-connection="c.id" :aria-labelledby="`bank-${c.id}`">
          <div class="flex items-start gap-3">
            <div class="min-w-0 flex-1 space-y-1">
              <h2 :id="`bank-${c.id}`" class="type-card t-text flex flex-wrap items-center gap-2">
                <span class="truncate">{{ c.label ?? "Bank" }}</span>
                <span class="rounded-md px-2 py-0.5 text-xs font-medium" :class="STATUS[c.status ?? 'active']?.cls ?? 't-bg-subtle t-text-muted'">
                  {{ STATUS[c.status ?? "active"]?.label ?? c.status }}
                </span>
              </h2>
              <p class="text-xs t-text-muted">
                <span :role="c.awaiting_rows && c.status === 'active' ? 'status' : undefined" data-testid="bank-updated">{{ updatedText(c) }}</span>
                <template v-if="c.provider === 'demo'"> · Sample data</template>
              </p>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <AppButton variant="ghost" size="icon-sm" :aria-label="`More actions for ${c.label ?? 'this bank'}`" :disabled="saving.is(c.id)"><Icon name="lucide:ellipsis" /></AppButton>
              </DropdownMenuTrigger>
              <AppDropdownMenuContent align="end">
                <DropdownMenuItem @select="syncNow(c)"><Icon name="lucide:refresh-cw" class="w-4 h-4 mr-2" /> Sync now</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem class="text-destructive" @select="disconnect(c)"><Icon name="lucide:unplug" class="w-4 h-4 mr-2" /> Disconnect</DropdownMenuItem>
              </AppDropdownMenuContent>
            </DropdownMenu>
          </div>

          <div v-if="c.status === 'failing' || (c.status === 'active' && (c.deactivates_on || stoppedNames(c).length))" class="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3" data-testid="bank-relink">
            <p class="text-sm t-text">
              <template v-if="c.status === 'failing'">The bank asked you to sign in again before it sends more rows.</template>
              <template v-else>
                <template v-if="stoppedNames(c).length">{{ andList.format(stoppedNames(c)) }} stopped updating. </template>
                <template v-if="c.deactivates_on">Reconnect by {{ fdate(c.deactivates_on) }}, or the bank stops sending rows.</template>
              </template>
            </p>
            <AppButton size="sm" variant="outline" :saving="saving.is(c.id, 'relink')" :disabled="saving.is(c.id)" @click="relink(c)">Reconnect</AppButton>
          </div>

          <ul v-if="accountsOf(c).length" class="divide-y rounded-xl border" data-testid="bank-accounts">
            <li v-for="a in accountsOf(c)" :key="a.id" class="p-3 sm:p-4 space-y-3" :data-account="a.id">
              <div class="flex items-start gap-3">
                <div class="min-w-0 flex-1">
                  <p class="font-medium t-text flex flex-wrap items-center gap-2">
                    <span class="truncate">{{ accountLabel(a) }}</span>
                    <span v-if="a.status === 'hidden'" class="rounded-md px-2 py-0.5 text-xs font-medium t-bg-subtle t-text-muted">Hidden</span>
                    <span v-else-if="a.status === 'disconnected'" class="rounded-md px-2 py-0.5 text-xs font-medium t-bg-subtle t-text-muted">Disconnected</span>
                  </p>
                  <p v-if="a.subtype" class="text-xs t-text-muted capitalize">{{ a.subtype }}</p>
                  <p v-if="a.balance_current != null && a.status !== 'disconnected'" class="text-sm t-text" data-testid="bank-balance">
                    <BankBalanceAmount :amount="a.balance_current" /><span v-if="a.balance_at" class="t-text-muted"> as of {{ fdate(a.balance_at) }}</span>
                  </p>
                </div>
                <AppButton v-if="a.status === 'active' && uploadedTwin(a)" size="sm" variant="outline" :saving="saving.is(a.id, 'statements')" :disabled="saving.is(a.id)" data-testid="past-same-as" @click="linkUploaded(a, uploadedTwin(a)!)">
                  This Is the Account I Uploaded
                </AppButton>
              </div>
              <div v-if="a.status !== 'disconnected'" class="grid gap-3 sm:grid-cols-2">
                <div class="space-y-1">
                  <Label :for="`fund-${a.id}`">Holds the fund</Label>
                  <FundsFundSelect :id="`fund-${a.id}`" :org-id="selectedOrgId" :model-value="shown(a).fund ?? ''" :disabled="saving.is(a.id)" @update:model-value="setFund(a, $event)" />
                </div>
                <div class="space-y-2">
                  <label class="flex items-center justify-between gap-3 text-sm t-text">
                    Owners see the balance
                    <AppSwitch :model-value="shown(a).owner_visible" :disabled="saving.is(a.id)" aria-label="Owners see the balance" @update:model-value="patchAccount(a, { owner_visible: $event })" />
                  </label>
                  <label class="flex items-center justify-between gap-3 text-sm t-text">
                    Online payments land here
                    <AppSwitch :model-value="shown(a).receives_payments" :disabled="saving.is(a.id)" aria-label="Online payments land here" @update:model-value="patchAccount(a, { receives_payments: $event })" />
                  </label>
                  <label class="flex items-center justify-between gap-3 text-sm t-text">
                    Hide this account
                    <AppSwitch :model-value="shown(a).status === 'hidden'" :disabled="saving.is(a.id)" aria-label="Hide this account" @update:model-value="patchAccount(a, { status: $event ? 'hidden' : 'active' })" />
                  </label>
                </div>
              </div>
              <p v-if="rowError[a.id]" role="alert" class="text-sm text-destructive">{{ rowError[a.id] }}</p>
            </li>
          </ul>
        </section>

        <section v-if="orphans.length" class="ios-card p-4 sm:p-6 space-y-3" aria-labelledby="bank-past">
          <h2 id="bank-past" class="type-card t-text">Disconnected accounts</h2>
          <p class="text-sm t-text-muted">Their history stays in the feed.</p>
          <ul class="divide-y rounded-xl border">
            <li v-for="a in orphans" :key="a.id" class="p-3 text-sm t-text">{{ accountLabel(a) }}</li>
          </ul>
        </section>
      </template>

      <section v-if="!pending && !off && !error && !phone && selectedOrgId && assist" class="ios-card p-4 sm:p-6 space-y-3" aria-labelledby="bank-assist" data-testid="bank-assist">
        <h2 id="bank-assist" class="type-card t-text flex flex-wrap items-center gap-2">Payee Assistant <AiSpendMark label="Uses credits" /></h2>
        <AppSegmentedControl
          :model-value="assistChoice"
          :items="ASSIST_ITEMS"
          size="sm"
          fill
          label="Payee assistant"
          @update:model-value="saveAssist({ setting: $event as Assist })"
        />
        <p class="text-sm t-text-muted" data-testid="bank-assist-help">{{ ASSIST_HELP[assistChoice] }} It only reads the payee's name, never amounts, dates or people.</p>
        <form v-if="assistChoice !== 'off'" class="space-y-1" data-testid="bank-assist-cap" @submit.prevent="saveCap">
          <Label for="assist-cap">Most credits a month</Label>
          <div class="flex items-center gap-2">
            <AppInput id="assist-cap" v-model="capInput" type="number" min="0" step="1" inputmode="numeric" class="max-w-48" />
            <AppButton type="submit" variant="outline" size="sm" :saving="saving.is('assist')" :disabled="saving.is('assist')">Save</AppButton>
          </div>
          <p class="text-xs t-text-muted">When the assistant has used this many credits in a month it stops until the next month.</p>
        </form>
        <p v-if="assistError" role="alert" class="text-sm text-destructive">{{ assistError }}</p>
      </section>

      <PastBooksStatementAccounts v-if="!pending && past && selectedOrgId" :org-id="selectedOrgId" :past="past" @changed="pastChanged" @upload="uploadOpen = true" />
      <PastBooksStatementWizard v-if="past?.canUpload && selectedOrgId" v-model:open="uploadOpen" :org-id="selectedOrgId" :past="past" @done="pastChanged" @account-added="pastChanged" />
    </PageContainer>
  </div>
</template>
