<script setup lang="ts">
import { toast } from "vue-sonner";
import type { PaymentRequest, PaymentTransaction } from "#core/types/directus";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { dueSplit, num, owed } from "#core/shared/home/glances";
import { chargeIdsOf, type StoredPayment } from "#core/shared/billing/charge-detail";
import { forOwnerWords, type ChargeForOwner } from "#core/shared/billing/managed";
import { ON_ITS_WAY_LABEL } from "#core/shared/billing/pending-payments";
import type { Fact, HeaderMoreItem, SplitItem } from "~/components/App/header-types";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const { selectedOrgId, currentOrg } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
// Each charge opens its own page: what it is for, its payments, its receipt.
const chargePath = (id: string | number) => buildOrgPath(`/payments/${id}`);
const { list: listTransactions } = useDirectusItems<PaymentTransaction>("payment_transactions");

// The member's hoa_members id (payment_requests.member is a hoa_members M2O).
const memberId = computed(() => currentOrg.value?.id ?? null);

// Their own account statement as a PDF (docs/spec-receivables.md §6, Decided 9):
// the route gives an owner only their own charges and credit. Receivables is a
// Collect feature, so the button follows the module.
const { isEnabled } = useModules();
const orgName = computed(() => (currentOrg.value?.organization as { name?: string } | undefined)?.name ?? null);
const { download: downloadStatement, busy: statementBusy } = useStatementPdf(selectedOrgId, orgName);
async function saveStatement() {
  try {
    await downloadStatement();
  } catch (e) {
    const x = e as { data?: { message?: string }; message?: string };
    toast.error(x?.data?.message || x?.message || "The statement could not be made.");
  }
}

// --- Data ---------------------------------------------------------------
// The caller's own charges come from a server route (not the Directus SDK):
// each carries its fund's name, which a member cannot read in Directus, and the
// credit they hold (docs/spec-funds.md §6).
// While QuickBooks leads (docs/spec-quickbooks.md Decided 12) the route says
// which charges are `payable` online (none) and `counted` in the balance (the
// QuickBooks copies only), and the credit is QuickBooks' unapplied payments.
// `on_its_way`: a bank payment on it is still clearing (spec-payments-exact §3): no second payment.
type OwnCharge = PaymentRequest & { fundName?: string | null; payable?: boolean; counted?: boolean; on_its_way?: boolean; for_owner?: ChargeForOwner };
const { data: statement, status, refresh } = await useAsyncData(
  `member-payments-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value || !memberId.value) return { charges: [] as OwnCharge[], credit: 0, quickbooks_leads: false };
    return await $fetch<{ charges: OwnCharge[]; credit: number; quickbooks_leads?: boolean }>("/api/org/money/my-charges", { query: { orgId: selectedOrgId.value } });
  },
  { watch: [selectedOrgId, memberId], server: false }
);
const requests = computed(() => statement.value?.charges ?? []);
const credit = computed(() => statement.value?.credit ?? 0);
const quickbooksLeads = computed(() => statement.value?.quickbooks_leads === true);
const payable = (r: OwnCharge) => r.source !== "quickbooks" && r.payable !== false && !r.on_its_way;

// Community funds the board has opened to owners: balance and progress to target.
interface CommunityFund { id: string; name: string; kind: string; purpose: string | null; balance: number; target: number | null; progress: number | null }
const { data: fundsData } = await useAsyncData(
  `member-funds-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return { funds: [] as CommunityFund[] };
    return await $fetch<{ funds: CommunityFund[] }>("/api/org/funds", { query: { orgId: selectedOrgId.value } }).catch(() => ({ funds: [] as CommunityFund[] }));
  },
  { watch: [selectedOrgId], server: false }
);
const communityFunds = computed(() => (fundsData.value?.funds ?? []).filter((f) => (f as any).status !== "closed"));
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const { data: transactions } = await useAsyncData(
  `member-transactions-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value || !memberId.value) return [];
    const rows = await listTransactions({
      fields: ["id", "amount", "status", "description", "receipt_url", "date_created", "stripe_payment_method", "payment_request", "metadata"],
      filter: {
        organization: { _eq: selectedOrgId.value },
        member: { _eq: memberId.value },
        status: { _eq: "succeeded" },
      },
      sort: ["-date_created"],
      limit: 20,
    });
    return (rows || []) as PaymentTransaction[];
  },
  { watch: [selectedOrgId, memberId], server: false }
);

// Oldest due first: the overdue charge leads, and next month's waits at the
// bottom. The fetch sorts by creation, newest first, which put them the other way round.
const dueTime = (r: { due_date?: string | null }) => {
  const t = Date.parse(r.due_date ?? "");
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
};
const outstanding = computed(() =>
  (requests.value || [])
    .filter((r) => ["active", "overdue", "partially_paid"].includes(r.status as string))
    .sort((a, b) => dueTime(a) - dueTime(b))
);
// The statement is grouped by fund once the charges span more than one.
const fundGroups = computed(() => {
  const groups = new Map<string, { name: string; items: OwnCharge[]; owed: number }>();
  for (const r of outstanding.value) {
    const name = r.fundName || "Operating";
    if (!groups.has(name)) groups.set(name, { name, items: [], owed: 0 });
    const g = groups.get(name)!;
    g.items.push(r);
    g.owed += num(owed(r));
  }
  return [...groups.values()];
});
const grouped = computed(() => fundGroups.value.length > 1);
const paid = computed(() =>
  (requests.value || []).filter((r) => r.status === "paid")
);
// Directus sends money as strings: summed with `+` they concatenated, the total
// was never above 0, and the header never said what was due. dueSplit reads them
// as numbers and keeps next month's dues out of "due now", as Home does.
const balance = computed(() => dueSplit(outstanding.value.filter((r) => r.counted !== false)));

// History came from two places — Stripe transactions, and requests an admin
// marked paid offline — and used to render as two stacked `v-for`s in one
// tbody, which meant the list was only sorted within each half. Merging them
// into one shape first makes the whole history sort by date, and makes the
// sortable headers tell the truth. A paid charge a listed payment covers is
// that payment's row, not a second one (each charge paid by card, or recorded
// by an admin, has both).
const covered = computed(() => new Set((transactions.value || []).flatMap((tx) => chargeIdsOf(tx as StoredPayment))));
const history = computed(() => [
  ...(transactions.value || []).map((tx) => ({
    id: `tx-${tx.id}`,
    description: tx.description || "Payment",
    date: tx.date_created,
    amount: num(tx.amount),
    receiptUrl: tx.receipt_url || null,
    chargeId: typeof tx.payment_request === "object" ? tx.payment_request?.id ?? null : tx.payment_request ?? null,
  })),
  ...paid.value.filter((r) => !covered.value.has(String(r.id))).map((r) => ({
    id: `req-${r.id}`,
    description: r.for_owner ? `${r.title} · ${forOwnerWords(r.for_owner)}` : r.title,
    date: r.paid_at,
    amount: num(r.amount),
    receiptUrl: null,
    chargeId: r.id,
  })),
].sort((a, b) => (Date.parse(b.date ?? "") || 0) - (Date.parse(a.date ?? "") || 0)));

const historyColumns = [
  { key: "description", label: "Description" },
  { key: "date", label: "Date" },
  { key: "amount", label: "Amount", align: "right" as const, class: "tabular-nums" },
  { key: "receiptUrl", label: "Receipt", align: "right" as const },
];
// One payment, two lines: what and how much, then when (and a receipt link if
// Stripe issued one). As a labelled card per cell it took four rows a payment
// on a phone, each with "Receipt —" for every payment made offline.
const historyStack = { primary: "description", end: "amount", meta: ["date", "receiptUrl"], bare: ["date", "receiptUrl"] };

// --- Pay flow -----------------------------------------------------------
// The same pay sheet Home opens: one charge, titled with what it is and what is
// due. This page had its own centred "Make Payment" dialog, so paying the same
// charge looked different depending on where you started.
const payingId = ref<string | null>(null);
const payRequest = (request: PaymentRequest) => {
  payingId.value = String(request.id);
};
// The balance as the header's facts sentence: "$250.00 due now · $250.00
// upcoming · $40.00 credit". A prop, so it updates when the charges arrive.
const balanceFacts = computed<Fact[]>(() => {
  const facts: Fact[] = [];
  if (balance.value.dueNow > 0) facts.push({ value: currency(balance.value.dueNow), noun: "due now", tone: outstanding.value.some((r) => r.status === "overdue") ? "bad" : undefined });
  if (balance.value.upcoming > 0) facts.push({ value: currency(balance.value.upcoming), noun: "upcoming" });
  if (credit.value > 0) facts.push({ value: currency(credit.value), noun: "credit on your account" });
  return facts;
});
// The header's one filled action pays what is due first (the list is oldest
// due first), so the page's main job is a tap from the top on a phone.
const firstPayable = computed(() => outstanding.value.find(payable) ?? null);
const headerPay = computed<SplitItem | undefined>(() =>
  firstPayable.value
    ? { label: "Pay", icon: "heroicons:credit-card", testid: "payments-header-pay", onSelect: () => payRequest(firstPayable.value!) }
    : undefined
);
// The statement moved behind the header's ⋯ (calm shell: one filled action).
const headerMore = computed<HeaderMoreItem[]>(() =>
  isEnabled("receivables") && memberId.value
    ? [{ label: statementBusy.value ? "Making statement…" : "Download statement", icon: "lucide:file-down", testid: "payments-statement", onSelect: () => { if (!statementBusy.value) void saveStatement(); } }]
    : []
);
// Stripe confirms async via webhook; refresh shortly after to pick up status.
const handlePaymentSuccess = () => setTimeout(() => refresh(), 1500);

// Back from a Stripe redirect (3DS, a bank sign-in): say how it went, then clear
// Stripe's query so a reload does not say it again.
const returned = useRoute();
onMounted(async () => {
  const status = returned.query.redirect_status;
  if (!status && !returned.query.payment_success) return;
  if (status === "failed") toast.error("The payment did not go through. Nothing was charged.");
  else toast.success(status === "processing" ? "Your payment is being processed." : "Payment received.");
  handlePaymentSuccess();
  await navigateTo({ path: returned.path }, { replace: true });
});

// --- Formatting ---------------------------------------------------------
const currency = (value?: number | null) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value || 0);

// A due date is a calendar day, shown as written (core/shared/calendar-day.ts).
const formatDate = (date?: string | null) => formatCalendarDay(date, { year: "numeric", month: "long", day: "numeric" }, "No due date");

// The pill reads as the admin's Charges and Home do (chargeStatusLabel): "Upcoming"
// before the due day, "Due" on it, "Overdue" after it, even while the stored
// status is still `active`. An upcoming charge stays grey here: nothing is asked yet.
const statusLabel = (r: PaymentRequest) => chargeStatusLabel(r as any);
const statusClass = (r: PaymentRequest) =>
  statusLabel(r) === "Upcoming" ? "t-bg-subtle t-text-secondary" : chargeStatusClass(r as any);

// The type tag repeats the title when the title already names it
// ("Monthly dues — November 2026" over "Monthly Dues").
const showType = (r: PaymentRequest) => {
  const label = TYPE_LABEL[r.request_type as string] || r.request_type;
  return !!label && !String(r.title || "").toLowerCase().includes(String(label).toLowerCase());
};

const TYPE_LABEL: Record<string, string> = {
  monthly_dues: "Monthly Dues", assessment: "Assessment", late_fee: "Late Fee", other: "Other",
};
</script>

<template>
  <div class="ui-kit min-h-screen t-bg">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Payments"
        description="View and pay your HOA dues, assessments, and other charges."
        :primary="headerPay"
        :more="headerMore"
        :facts="balanceFacts"
      >
        <!-- The slot is always given: AppPageHeader reads its slots once, so a
             slot that appears only after the charges load never reached the header. -->
        <template #meta>
          <p v-if="quickbooksLeads" class="mt-3 text-sm t-text-muted" data-testid="payments-quickbooks-leads">
            Your community invoices through QuickBooks. Pay as your QuickBooks invoice says; this page shows what QuickBooks has.
          </p>
        </template>
      </AppPageHeader>

      <!-- The community's own Stripe mode (spec-payments-exact §7). -->
      <PaymentTestModeBand :org-id="selectedOrgId" />

      <!-- Loading — content-shaped skeleton matching the cards below -->
      <div v-if="pending" class="space-y-3">
        <div v-for="i in 3" :key="i" class="ios-card p-5">
          <div class="flex items-start justify-between gap-4">
            <div class="flex-1 min-w-0 space-y-2.5">
              <div class="river-skeleton h-4 w-2/5" :style="{ animationDelay: `${(i - 1) * 90}ms` }" />
              <div class="river-skeleton h-3 w-3/4" :style="{ animationDelay: `${(i - 1) * 90 + 40}ms` }" />
              <div class="river-skeleton h-3 w-1/3" :style="{ animationDelay: `${(i - 1) * 90 + 70}ms` }" />
            </div>
            <div class="river-skeleton h-7 w-24 flex-shrink-0 rounded-lg" :style="{ animationDelay: `${(i - 1) * 90}ms` }" />
          </div>
        </div>
      </div>

      <!-- Empty -->
      <AppEmptyState
        v-else-if="!requests?.length"
        icon="lucide:circle-check"
        title="You're all caught up"
        description="You have no charges from your community right now."
      />

      <template v-else>
        <!-- Outstanding -->
        <section v-if="outstanding.length" class="space-y-3">
          <h2 class="type-section">Outstanding</h2>
          <!-- Own container so `.stagger-item`'s :nth-child counts cards rather
               than giving the first slot to the <h2>. -->
          <div v-for="g in fundGroups" :key="g.name" class="space-y-3" :data-fund-group="g.name">
          <div v-if="grouped" class="flex items-baseline justify-between gap-3 px-1">
            <h3 class="text-sm font-medium t-text-secondary">{{ g.name }}</h3>
            <span class="text-sm t-text-muted tabular-nums">{{ currency(g.owed) }}</span>
          </div>
          <div class="grid gap-3">
          <div
            v-for="request in g.items"
            :key="request.id"
            data-record-row
            class="stagger-item ios-card p-5 relative"
            :class="{ 'card-attention': request.status === 'overdue' }"
          >
            <div class="flex flex-col-reverse sm:flex-row sm:items-start sm:justify-between gap-2 sm:gap-4">
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <!-- The title's link covers the card (after:inset-0); Pay Now sits above it. -->
                  <h3 class="font-semibold t-text">
                    <NuxtLink
                      :to="chargePath(request.id)"
                      class="after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
                      data-testid="payments-charge-link"
                    >{{ request.title }}</NuxtLink>
                  </h3>
                  <span
                    class="inline-flex px-2 py-0.5 rounded-md text-xs font-medium"
                    :class="statusClass(request)"
                  >{{ statusLabel(request) }}</span>
                  <span v-if="request.source === 'quickbooks'" class="inline-flex px-2 py-0.5 rounded-md text-xs font-medium t-bg-subtle t-text-muted" data-testid="from-quickbooks">From QuickBooks</span>
                  <span v-else-if="request.counted === false" class="inline-flex px-2 py-0.5 rounded-md text-xs font-medium t-bg-subtle t-text-muted" data-testid="before-quickbooks">Before QuickBooks, not counted</span>
                </div>
                <p v-if="request.for_owner" class="text-sm t-text-secondary mt-1" data-testid="payments-for-owner">{{ forOwnerWords(request.for_owner) }}</p>
                <p v-if="request.description" class="text-sm t-text-muted mt-1">{{ request.description }}</p>
                <div class="flex items-center flex-wrap gap-x-4 gap-y-1 text-sm t-text-muted mt-2">
                  <span class="inline-flex items-center gap-1">
                    <Icon name="heroicons:calendar" class="h-4 w-4" /> Due {{ formatDate(request.due_date) }}
                  </span>
                  <span v-if="request.reminder_sent_at" class="inline-flex items-center gap-1" data-testid="payment-reminder-sent">
                    <Icon name="heroicons:bell" class="h-4 w-4" /> Reminder sent {{ formatDate(request.reminder_sent_at) }}
                  </span>
                  <span v-if="showType(request)" class="inline-flex items-center gap-1">
                    <Icon name="heroicons:tag" class="h-4 w-4" /> {{ TYPE_LABEL[request.request_type as string] || request.request_type }}
                  </span>
                </div>
              </div>
              <div class="sm:text-right sm:shrink-0">
                <p class="text-2xl font-bold tabular-nums t-text">
                  {{ currency(owed(request)) }}
                </p>
                <p v-if="num(request.amount_paid) > 0" class="text-sm t-text-muted">
                  of {{ currency(request.amount) }}
                </p>
              </div>
            </div>

            <!-- Partial progress -->
            <div v-if="request.status === 'partially_paid' && request.amount" class="mt-4">
              <div class="w-full bg-black/[0.06] dark:bg-white/[0.08] rounded-full h-2">
                <div
                  class="bg-blue-600 h-2 rounded-full"
                  :style="{ width: `${Math.min(100, (num(request.amount_paid) / num(request.amount)) * 100)}%` }"
                />
              </div>
              <p class="text-xs t-text-muted mt-1">{{ currency(request.amount_paid) }} paid</p>
            </div>

            <p v-if="request.on_its_way" class="mt-4 inline-flex items-center gap-1 text-sm t-text-secondary" data-testid="payment-on-its-way">
              <Icon name="heroicons:clock" class="h-4 w-4" /> {{ ON_ITS_WAY_LABEL }}: your bank payment is clearing. It usually takes a few business days.
            </p>
            <div v-if="payable(request)" class="mt-4 relative z-10 w-fit">
              <AppButton class="rounded-md" @click="payRequest(request)">
                <Icon name="heroicons:credit-card" class="mr-2 h-4 w-4" /> Pay Now
              </AppButton>
            </div>
          </div>
          </div>
          </div>
        </section>

        <!-- Payment history (transactions with receipts) -->
        <section v-if="history.length" class="space-y-3">
          <h2 class="type-section">Payment History</h2>

          <!-- Phones: one grouped list per month. The desk keeps the sortable table. -->
          <PaymentHistoryMonths
            class="md:hidden"
            :rows="history"
            :charge-path="chargePath"
            :format-date="formatDate"
            :currency="currency"
          />
          <div class="hidden md:block ios-card overflow-hidden px-2 pb-2">
            <AppDataTable
              :columns="historyColumns"
              :rows="history"
              :stack="historyStack"
              empty-title="No payments yet"
              empty-description="Payments you make will show up here with their receipts."
              empty-icon="lucide:receipt"
              @row-click="(row) => row.chargeId && navigateTo(chargePath(row.chargeId as string))"
            >
              <template #cell-description="{ value }">
                <span class="t-text">{{ value }}</span>
              </template>
              <template #cell-date="{ value }">
                <span class="t-text-muted">{{ formatDate(value as string) }}</span>
              </template>
              <template #cell-amount="{ value }">
                <span class="font-medium t-text">{{ currency(value as number) }}</span>
              </template>
              <template #cell-receiptUrl="{ value }">
                <a
                  v-if="value"
                  :href="value as string"
                  target="_blank"
                  rel="noopener"
                  @click.stop
                  class="inline-flex items-center gap-1 t-text-accent underline-offset-2 hover:underline"
                >
                  Receipt <Icon name="lucide:external-link" class="h-3.5 w-3.5" />
                </a>
              </template>
            </AppDataTable>
          </div>
        </section>
      </template>

      <!-- Community funds the board has opened to owners (docs/spec-funds.md Q1) -->
      <section v-if="communityFunds.length" class="space-y-3" data-testid="community-funds">
        <h2 class="type-section">Community funds</h2>
        <div class="grid gap-3 sm:grid-cols-2">
          <div v-for="f in communityFunds" :key="f.id" class="ios-card p-5 space-y-2" :data-fund="f.id">
            <div class="flex items-start justify-between gap-3">
              <h3 class="font-semibold t-text min-w-0">{{ f.name }}</h3>
              <p class="text-lg font-semibold tabular-nums t-text shrink-0">{{ currency(f.balance) }}</p>
            </div>
            <p v-if="f.purpose" class="text-sm t-text-muted">{{ f.purpose }}</p>
            <div v-if="f.target" class="space-y-1">
              <div class="w-full bg-black/[0.06] dark:bg-white/[0.08] rounded-full h-2">
                <div class="bg-blue-600 h-2 rounded-full" :style="{ width: `${Math.max(0, Math.min(100, (f.progress ?? 0) * 100))}%` }" />
              </div>
              <p class="text-xs t-text-muted tabular-nums">{{ currency(f.balance) }} of {{ currency(f.target) }} goal</p>
            </div>
          </div>
        </div>
        <BankOwnerBalances v-if="selectedOrgId" :org-id="selectedOrgId" />
      </section>

      <HomePaySheet :charge-id="payingId" @close="payingId = null" @paid="handlePaymentSuccess" />
    </PageContainer>
  </div>
</template>
