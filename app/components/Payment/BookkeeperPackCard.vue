<!--
  BookkeeperPackCard — the monthly download for the outside bookkeeper
  (docs/spec-payments-desk.md §20.4): a month, the totals as one facts line
  ("Settled $12,535.00 · Fees $148.20 · 3 not settled $1,203.00"), each figure
  opening its rows, and Download. Reads GET /api/org/money/bookkeeper-pack/summary;
  the server decides who may (admin, a board seat, the `bookkeeper` grant). The
  card hides itself when the server says no or while QuickBooks leads (D-52).
  On a phone the totals show and Download stays at the desk.
-->
<script setup lang="ts">
interface Summary {
  month: string;
  viewer: { bookkeeper: boolean; isAdmin: boolean };
  totals: {
    settled: number;
    settlements: number;
    unbalanced: number;
    byFund: Array<{ fundId: string; fund: string; class: string; amount: number }>;
    fees: number;
    ownerFees: number;
    refunds: number;
    unidentified: number;
    notSettledCount: number;
    notSettled: number;
  };
  settlements: Array<{ settlement: string; kind: string; settledOn: string; bank: string; amount: number; difference: number }>;
  fees: Array<{ settlement: string; household: string; reference: string; ownerFee: number; fee: number }>;
  notSettled: Array<{ why: string; words: string; amount: number; date: string; household: string; method: string; reference: string }>;
}

const props = defineProps<{ orgId: string }>();
const emit = defineEmits<{ unavailable: [reason: "quickbooks" | "other_system" | "off"] }>();
const { buildOrgPath } = useOrgNavigation();
const phone = usePhoneLayout();

/** Last month by default: the month a bookkeeper closes. */
const lastMonth = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const month = ref(lastMonth());
/** The last 24 months, newest first: no month picker exists, and a bookkeeper closes recent months. */
const monthItems = computed(() => {
  const out: Array<{ value: string; label: string }> = [];
  const d = new Date();
  d.setDate(1);
  for (let i = 0; i < 24; i++) {
    out.push({ value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, label: d.toLocaleDateString("en-US", { month: "long", year: "numeric" }) });
    d.setMonth(d.getMonth() - 1);
  }
  return out;
});
const hidden = ref(false);

const { data, status, error, refresh } = await useAsyncData(
  () => `bookkeeper-pack-${props.orgId}-${month.value}`,
  () => $fetch<Summary>("/api/org/money/bookkeeper-pack/summary", { query: { orgId: props.orgId, month: month.value } }),
  { server: false, watch: [() => props.orgId, month] }
);
watch(error, (e: any) => {
  const code = e?.statusCode ?? e?.status;
  if (code === 403 || code === 404 || code === 409) {
    hidden.value = true;
    emit("unavailable", code !== 409 ? "off" : e?.data?.data?.reason === "other_system_leads" ? "other_system" : "quickbooks");
  }
});
// An answer without totals is not the pack's: treat it as unavailable rather than render half a card.
watch(data, (d) => {
  if (d && !(d as Partial<Summary>).totals) hidden.value = true;
});
const pending = computed(() => status.value === "idle" || status.value === "pending");

const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });
const open = ref<"settled" | "fees" | "notSettled" | null>(null);
const toggle = (k: "settled" | "fees" | "notSettled") => (open.value = open.value === k ? null : k);

const downloadUrl = computed(() => `/api/org/money/bookkeeper-pack?orgId=${encodeURIComponent(props.orgId)}&month=${month.value}`);
const fdate = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
</script>

<template>
  <section v-if="!hidden" class="ios-card p-4 sm:p-5 space-y-3" aria-labelledby="pack-title" data-testid="bookkeeper-pack">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 id="pack-title" class="type-card t-text">Bookkeeper's Pack</h2>
        <p class="text-sm t-text-muted">Everything that reached the bank in the month, one row per fund, fees apart, for QuickBooks or any bookkeeping software.</p>
      </div>
      <div class="flex items-center gap-2">
        <Label for="pack-month" class="sr-only">Month</Label>
        <select id="pack-month" v-model="month" class="px-3 py-1.5 border rounded-md bg-background text-sm" data-testid="pack-month">
          <option v-for="m in monthItems" :key="m.value" :value="m.value">{{ m.label }}</option>
        </select>
        <AppButton v-if="!phone" as-child size="sm">
          <a :href="downloadUrl" download data-testid="pack-download"><Icon name="lucide:download" class="w-4 h-4 mr-1.5" /> Download</a>
        </AppButton>
      </div>
    </div>

    <div v-if="pending && !data" class="py-4 flex justify-center">
      <span class="spinner-ios" role="status" aria-label="Loading the pack" />
    </div>
    <p v-else-if="error && !hidden" role="alert" class="text-sm text-destructive">
      The totals didn't load. <ActionButton link class="text-sm" @click="refresh()">Try again</ActionButton>
    </p>
    <template v-else-if="data?.totals">
      <AppFactsLine>
        <ActionButton link class="text-sm" :pressed="open === 'settled'" data-fact="settled" @click="toggle('settled')">
          Settled <strong class="tabular-nums">{{ money(data.totals.settled) }}</strong>
        </ActionButton>
        <span class="mx-1.5" aria-hidden="true">·</span>
        <ActionButton link class="text-sm" :pressed="open === 'fees'" data-fact="fees" @click="toggle('fees')">
          Fees <strong class="tabular-nums">{{ money(data.totals.fees) }}</strong>
        </ActionButton>
        <span class="mx-1.5" aria-hidden="true">·</span>
        <ActionButton link class="text-sm" :pressed="open === 'notSettled'" data-fact="not-settled" @click="toggle('notSettled')">
          <strong class="tabular-nums">{{ data.totals.notSettledCount }}</strong> not settled <strong class="tabular-nums">{{ money(data.totals.notSettled) }}</strong>
        </ActionButton>
      </AppFactsLine>

      <p v-if="data.totals.unbalanced" class="text-sm text-warning" data-testid="pack-unbalanced">
        {{ data.totals.unbalanced }} {{ data.totals.unbalanced === 1 ? "payout or deposit does" : "payouts or deposits do" }} not return to zero. The pack's read-me names {{ data.totals.unbalanced === 1 ? "it" : "them" }}.
      </p>

      <ul v-if="open === 'settled'" class="divide-y rounded-xl border text-sm" data-rows="settled">
        <li v-if="!data.settlements.length" class="p-3 t-text-muted">Nothing reached the bank this month.</li>
        <li v-for="s in data.settlements" :key="s.settlement" class="p-3 flex items-center justify-between gap-3">
          <span class="min-w-0 truncate">{{ s.kind === "payout" ? "Stripe payout" : "Deposit" }} {{ fdate(s.settledOn) }}<span v-if="s.bank" class="t-text-muted"> · {{ s.bank }}</span></span>
          <span class="tabular-nums">{{ money(s.amount) }}<span v-if="s.difference" class="text-warning"> ({{ money(s.difference) }} off)</span></span>
        </li>
        <li v-for="f in data.totals.byFund" :key="f.fundId" class="p-3 flex items-center justify-between gap-3 t-text-muted">
          <span>{{ f.fund }}<span v-if="f.class !== f.fund"> · class {{ f.class }}</span></span>
          <span class="tabular-nums">{{ money(f.amount) }}</span>
        </li>
      </ul>
      <ul v-else-if="open === 'fees'" class="divide-y rounded-xl border text-sm" data-rows="fees">
        <li v-if="!data.fees.length" class="p-3 t-text-muted">No online payments settled this month.</li>
        <li v-for="(f, i) in data.fees" :key="i" class="p-3 flex items-center justify-between gap-3">
          <span class="min-w-0 truncate">{{ f.household || "A payment" }}<span class="t-text-muted"> · owner's fee {{ money(f.ownerFee) }}</span></span>
          <span class="tabular-nums">{{ money(f.fee) }}</span>
        </li>
      </ul>
      <ul v-else-if="open === 'notSettled'" class="divide-y rounded-xl border text-sm" data-rows="not-settled">
        <li v-if="!data.notSettled.length" class="p-3 t-text-muted">Everything received by month end reached the bank.</li>
        <li v-for="(n, i) in data.notSettled" :key="i" class="p-3 flex items-center justify-between gap-3">
          <span class="min-w-0 truncate">{{ n.household || "Not named yet" }}<span class="t-text-muted"> · {{ fdate(n.date) }} · {{ n.method }} · {{ n.words }}</span></span>
          <span class="tabular-nums">{{ money(n.amount) }}</span>
        </li>
      </ul>

      <AppDeskOnly v-if="phone" label="Download on a computer" hint="Open it on a computer to download the pack." />
      <p v-if="data.viewer.isAdmin && !phone" class="text-xs t-text-muted">
        Each fund posts under its class name.
        <NuxtLink :to="buildOrgPath('/admin/settings/funds')" class="underline">Set class names</NuxtLink>
      </p>
    </template>
  </section>
</template>
