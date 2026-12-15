<!--
  PayoutMap — where each fund's money goes (docs/spec-fund-routing.md §5,
  package 6.2a). One row per fund with the bank account its money is paid out
  to; the community's payout accounts with their state; the last payouts,
  what is waiting to clear, and the most held in Stripe. An admin changes the
  map, adds a bank account (Stripe.js token: the numbers never reach our
  server), makes one the default, or removes one; the Treasurer reads.
  Reads GET /api/org/money/payout-accounts. Plain words only (§1 rule 9).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import PayoutMapBankForm from "~/components/Funds/PayoutMapBankForm.vue";
import { failureReason } from "#core/shared/failure-reason";

interface Account {
  id: string;
  last4: string | null;
  bankName: string | null;
  isDefault: boolean;
  status: "pending" | "active" | "failing" | "removed";
  failureMessage: string | null;
  bankAccountId: string | null;
  label: string;
  fundIds: string[];
  owedCents: number;
}
interface FundRow { id: string; name: string; kind: string; status: string; payoutAccountId: string | null; withDefault: boolean; defaultAccountId: string | null }
interface MapData {
  testMode: boolean;
  canChange: boolean;
  hasConnectAccount: boolean;
  routing: "sweep" | "routed";
  routingFrom: string | null;
  stripeProblem: string | null;
  accounts: Account[];
  funds: FundRow[];
  unmapped: string[];
  banks: Array<{ id: string; name: string | null; mask: string | null }>;
  lastSent: { date: string; lines: Array<{ accountId: string | null; cents: number; status: string | null }> } | null;
  waiting: { cents: number; clearsBy: string | null } | null;
  mostHeldCents: number;
}

const props = defineProps<{ orgId: string }>();
const { confirm } = useConfirm();

const { data, status, error, refresh } = await useAsyncData(
  () => `payout-map-${props.orgId}`,
  () => $fetch<MapData>("/api/org/money/payout-accounts", { query: { orgId: props.orgId } }),
  { server: false, watch: [() => props.orgId] }
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const accounts = computed(() => data.value?.accounts ?? []);
const funds = computed(() => data.value?.funds ?? []);
const canChange = computed(() => data.value?.canChange === true);
const defaultAccount = computed(() => accounts.value.find((a) => a.isDefault) ?? null);
const accountOf = (id: string | null) => (id ? (accounts.value.find((a) => a.id === id) ?? null) : null);
const fundName = (id: string) => funds.value.find((f) => f.id === id)?.name ?? "A fund";

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const fdate = (d?: string | null) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
const errorOf = (e: any) => failureReason(e, "That didn't work.");

const STATUS_WORDS: Record<string, string> = { pending: "Waiting for Stripe", failing: "The bank refused the last payout" };

/** A label that already ends "· default" (two banks alike, 6.5) needs no second "default". */
const saysDefault = (label: string) => label.endsWith(" · default");

/** What a fund's row says on the right: its account, or the default it travels with. */
function destination(f: FundRow): { text: string; note: string | null; account: Account | null } {
  const acc = accountOf(f.payoutAccountId);
  if (acc) return { text: acc.label, note: acc.isDefault && !saysDefault(acc.label) ? "default" : null, account: acc };
  const def = defaultAccount.value;
  if (f.kind === "operating") return { text: def ? def.label : "Stripe's default account", note: def && saysDefault(def.label) ? null : "default", account: def };
  return { text: def ? `Sent with Operating's, ${def.label}` : "Sent with Operating's", note: null, account: def };
}

// ── Change a fund's account ──────────────────────────────────────────────────
// One save per row; `choice` keeps the picker on what was chosen through the (slow) reread.
const saving = useSaving({ rows: true });
const rowError = reactive<Record<string, string>>({});
async function mapFund(f: FundRow, value: string) {
  const payoutAccountId = value === "default" ? null : value;
  if ((f.payoutAccountId ?? null) === payoutAccountId) return;
  await saving.run(
    f.id,
    async () => {
      delete rowError[f.id];
      try {
        await $fetch("/api/org/money/payout-accounts/map", { method: "PATCH", body: { orgId: props.orgId, fundId: f.id, payoutAccountId } });
        toast.success(`${f.name}'s money now goes to ${payoutAccountId ? (accountOf(payoutAccountId)?.label ?? "that account") : "the default account"}`);
        await refresh();
      } catch (e) {
        rowError[f.id] = errorOf(e);
      }
    },
    { choice: value },
  );
}
const choices = computed(() => accounts.value.filter((a) => a.status !== "failing" && a.status !== "removed"));

// ── Accounts ─────────────────────────────────────────────────────────────────
async function makeDefault(a: Account) {
  await saving.run(
    a.id,
    async () => {
      delete rowError[a.id];
      try {
        await $fetch(`/api/org/money/payout-accounts/${a.id}`, { method: "PATCH", body: { orgId: props.orgId, isDefault: true } });
        toast.success(`${a.label} is now the default`);
        await refresh();
      } catch (e) {
        rowError[a.id] = errorOf(e);
      }
    },
    { button: "default" },
  );
}
async function remove(a: Account) {
  const ok = await confirm({
    title: `Remove ${a.label}?`,
    body: "Stripe stops sending money to it. You can add it again later.",
    confirmLabel: "Remove",
    destructive: true,
  });
  if (!ok) return;
  await saving.run(
    a.id,
    async () => {
      delete rowError[a.id];
      try {
        // A plain string: the typed routes read `[id]` and `map` as one pattern.
        const url: string = `/api/org/money/payout-accounts/${a.id}`;
        await $fetch(url, { method: "DELETE", query: { orgId: props.orgId } });
        toast.success("Bank account removed");
        await refresh();
      } catch (e) {
        rowError[a.id] = errorOf(e);
      }
    },
    { button: "remove" },
  );
}
/** §4.8: send a failing account's funds with Operating's for now. */
const sendWithOperating = (a: Account) =>
  saving.run(
    a.id,
    async () => {
      for (const fid of a.fundIds) {
        const f = funds.value.find((x) => x.id === fid);
        if (f && f.status !== "closed") await mapFund(f, "default");
      }
    },
    { button: "operating" },
  );

// ── Add ──────────────────────────────────────────────────────────────────────
const addOpen = ref(false);
const linkBank = ref<string>("");
/** The form runs this inside its own save: an error shows there, over the kept values. */
async function add(token: { id: string; last4: string | null }) {
  const r = await $fetch<{ account: { label: string } }>("/api/org/money/payout-accounts", {
    method: "POST",
    body: { orgId: props.orgId, token: token.id, bankAccountId: linkBank.value || null },
  });
  toast.success(`${r.account.label} added`);
  addOpen.value = false;
  await refresh();
}
function openAdd(prefill?: Account) {
  linkBank.value = prefill?.bankAccountId ?? "";
  addOpen.value = true;
}
const suggestedBanks = computed(() => data.value?.banks ?? []);

const phone = usePhoneLayout();
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="payout-map-title" data-testid="payout-map">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="payout-map-title" class="type-card t-text">Where each fund's money goes</h2>
      <span v-if="data" class="type-meta t-text-muted" data-testid="payout-schedule">
        {{ data.routing === "routed" ? "Payouts: each day, one per account" : "Payouts: all to the default account" }}
      </span>
    </div>

    <div v-if="pending && !data" class="py-8 flex justify-center">
      <span class="spinner-ios" role="status" aria-label="Loading bank accounts" />
    </div>
    <p v-else-if="error" role="alert" class="text-sm text-destructive">{{ errorOf(error) }}</p>
    <p v-else-if="data && !data.hasConnectAccount" class="text-sm t-text-muted">Set up payments first: the bank accounts are kept on the community's Stripe account.</p>

    <template v-else-if="data">
      <p v-if="data.stripeProblem" class="text-sm text-warning">{{ data.stripeProblem }}</p>

      <ul class="divide-y rounded-xl border" data-testid="payout-map-funds">
        <li v-for="f in funds" :key="f.id" class="p-3 sm:p-4 min-h-11 space-y-1" :data-map-fund="f.id">
          <div class="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
            <p class="font-medium t-text sm:w-48 shrink-0 truncate">
              {{ f.name }}<span v-if="f.status === 'closed'" class="type-meta t-text-muted"> · Closed</span>
            </p>
            <p class="flex-1 min-w-0 text-sm t-text-muted sm:t-text flex flex-wrap items-center gap-x-2 gap-y-1">
              <!-- The arrow and the account are one piece, so the arrow never wraps alone (1280 walk). -->
              <span class="flex min-w-0 max-w-full items-center gap-2">
                <span aria-hidden="true" class="hidden sm:inline shrink-0">→</span>
                <span class="truncate" :title="destination(f).text">{{ destination(f).text }}</span>
              </span>
              <span v-if="destination(f).note" class="type-meta t-text-muted">{{ destination(f).note }}</span>
              <span v-if="destination(f).account && destination(f).account!.status !== 'active'" class="type-meta text-warning">
                {{ STATUS_WORDS[destination(f).account!.status] }}
              </span>
            </p>
            <select
              v-if="canChange && !phone && f.status !== 'closed'"
              :value="saving.choice(f.id, f.payoutAccountId ?? 'default')"
              :aria-label="`Bank account for ${f.name}`"
              :disabled="saving.is(f.id)"
              class="px-3 py-1.5 border rounded-md bg-background text-sm sm:w-72"
              :data-map-select="f.id"
              @change="mapFund(f, ($event.target as HTMLSelectElement).value)"
            >
              <option value="default">{{ f.kind === "operating" ? "The default account" : "With Operating's (default)" }}</option>
              <option v-for="a in choices" :key="a.id" :value="a.id">{{ a.label }}</option>
            </select>
          </div>
          <p v-if="data.unmapped.includes(f.id) && f.kind !== 'operating'" class="text-xs t-text-muted">{{ f.name }} has no account of its own: its money is sent with Operating's.</p>
          <p v-if="rowError[f.id]" role="alert" class="text-sm text-destructive">{{ rowError[f.id] }}</p>
        </li>
      </ul>

      <div class="space-y-1 text-sm" data-testid="payout-map-summary">
        <p v-if="data.lastSent" class="t-text">
          <span class="t-text-muted">Last sent</span> {{ fdate(data.lastSent.date) }} ·
          <template v-for="(l, i) in data.lastSent.lines" :key="i">{{ i ? " · " : "" }}{{ accountOf(l.accountId)?.label ?? "An account" }} {{ money(l.cents) }}</template>
        </p>
        <p v-if="data.waiting" class="t-text">
          <span class="t-text-muted">Waiting</span> {{ money(data.waiting.cents) }}<template v-if="data.waiting.clearsBy"> clears by {{ fdate(data.waiting.clearsBy) }}</template>
        </p>
        <p v-if="data.mostHeldCents > 0" class="t-text-muted">Most held in Stripe in the last 12 months: {{ money(data.mostHeldCents) }} (tell your insurer)</p>
      </div>

      <div class="space-y-2">
        <h3 class="type-meta t-text-muted">Bank accounts</h3>
        <AppEmptyState v-if="!accounts.length" icon="lucide:landmark" title="No bank accounts yet" description="Stripe pays out to the account chosen when payments were set up. Add another to keep a fund's money apart." size="sm" />
        <ul v-else class="divide-y rounded-xl border" data-testid="payout-accounts">
          <li v-for="a in accounts" :key="a.id" class="p-3 sm:p-4 space-y-1" :data-payout-account="a.id">
            <div class="flex flex-wrap items-center gap-2">
              <p class="flex-1 min-w-0 t-text truncate">
                {{ a.label }}<span v-if="a.isDefault && !saysDefault(a.label)" class="type-meta t-text-muted"> · default</span>
              </p>
              <span v-if="a.status !== 'active'" class="type-meta" :class="a.status === 'failing' ? 'text-destructive' : 'text-warning'">{{ STATUS_WORDS[a.status] }}</span>
              <template v-if="canChange && !phone">
                <AppButton v-if="!a.isDefault && a.status === 'active'" size="sm" variant="ghost" :saving="saving.is(a.id, 'default')" :disabled="saving.is(a.id)" @click="makeDefault(a)">Make Default</AppButton>
                <AppButton v-if="!a.isDefault" size="sm" variant="ghost" class="text-destructive" :saving="saving.is(a.id, 'remove')" :disabled="saving.is(a.id)" :data-remove="a.id" @click="remove(a)">Remove</AppButton>
              </template>
            </div>
            <p v-if="a.fundIds.length" class="text-xs t-text-muted">Holds {{ a.fundIds.map(fundName).join(", ") }}</p>
            <div v-if="a.status === 'failing'" class="space-y-2">
              <p class="text-sm text-destructive">
                The bank refused the last payout<template v-if="a.failureMessage"> ({{ a.failureMessage }})</template>. Its money stays in Stripe until you fix the account, or send these funds' money with Operating's for now.
              </p>
              <div v-if="canChange && !phone" class="flex flex-wrap gap-2">
                <AppButton size="sm" variant="outline" :disabled="saving.is(a.id)" @click="openAdd(a)">Fix the Account</AppButton>
                <AppButton v-if="a.fundIds.length" size="sm" variant="outline" :saving="saving.is(a.id, 'operating')" :disabled="saving.is(a.id)" @click="sendWithOperating(a)">Send With Operating</AppButton>
              </div>
            </div>
            <p v-if="rowError[a.id]" role="alert" class="text-sm text-destructive">{{ rowError[a.id] }}</p>
          </li>
        </ul>
      </div>

      <div v-if="canChange && !phone" class="flex justify-end">
        <AppButton size="sm" data-testid="add-payout-account" @click="openAdd()">
          <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add a Bank Account
        </AppButton>
      </div>
    </template>

    <AppBottomSheet v-model:open="addOpen" title="Add a Bank Account" size="md">
      <div class="space-y-4">
        <div v-if="suggestedBanks.length" class="space-y-1.5">
          <Label for="pb-feed">The same account in your bank feed (optional)</Label>
          <select id="pb-feed" v-model="linkBank" class="w-full px-3 py-2 border rounded-md bg-background">
            <option value="">None</option>
            <option v-for="b in suggestedBanks" :key="b.id" :value="b.id">{{ b.name ?? "Bank account" }}{{ b.mask ? ` ••${b.mask}` : "" }}</option>
          </select>
        </div>
        <PayoutMapBankForm v-if="addOpen && data" :test-mode="data.testMode" :add="add" @cancel="addOpen = false" />
      </div>
    </AppBottomSheet>
  </section>
</template>
