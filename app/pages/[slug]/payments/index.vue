<script setup lang="ts">
import type { WaysToPay } from "#core/shared/payments/ways";
import type { MyNotice } from "~/components/Payment/MyWays.vue";
import { useMediaQuery } from "@vueuse/core";
import { toast } from "vue-sonner";
import type { PaymentRequest, PaymentTransaction } from "#core/types/directus";
import { formatCalendarDay } from "#core/shared/calendar-day";
import type { KeptIn } from "#core/shared/funds/kept-in";
import { num } from "#core/shared/home/glances";
import { chargeIdsOf, type StoredPayment } from "#core/shared/billing/charge-detail";
import { forOwnerWords, type ChargeForOwner } from "#core/shared/billing/managed";
import { ON_ITS_WAY_LABEL } from "#core/shared/billing/pending-payments";
import { allBills, localDay, payerBooks, tickedOwesCents, type Bill, type BillState, type MyChargesResponse } from "#core/shared/billing/bills";
import { savedMethodName, type MyMethod } from "#core/shared/billing/saved-methods";
import { ownerPlans, planBillKeys, planCardHeading, planOffers, type PlanOfferPlace } from "#core/shared/billing/payment-plan-view";
import type { PlanView } from "#core/shared/billing/payment-plan-run";
import type { OwnerBalance } from "#core/shared/money/owner-balance";
import { waitForBooking } from "#core/app/composables/usePaymentBooked";
import type { Fact, HeaderMoreItem, SplitItem } from "~/components/App/header-types";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const NuxtLink = resolveComponent("NuxtLink");
const { selectedOrgId, currentOrg } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
// Each charge opens its own page: what it is for, its payments, its receipt.
const chargePath = (id: string | number) => buildOrgPath(`/payments/${id}`);
const { list: listTransactions } = useDirectusItems<PaymentTransaction>("payment_transactions");
const receiptHref = (id: string | number) => `/api/org/money/receipts/${encodeURIComponent(String(id))}.pdf?orgId=${encodeURIComponent(selectedOrgId.value ?? "")}`;

// The member's hoa_members id (payment_requests.member is a hoa_members M2O).
const memberId = computed(() => currentOrg.value?.id ?? null);

// Their own account statement as a PDF: this year, from My account's lines
// (docs/spec-payments-owner.md §5.4).
const orgName = computed(() => (currentOrg.value?.organization as { name?: string } | undefined)?.name ?? null);
const { downloadMine: downloadStatement, busy: statementBusy } = useStatementPdf(selectedOrgId, orgName);
async function saveStatement() {
  try {
    await downloadStatement();
  } catch (e) {
    toast.error(failureReason(e, "The statement could not be made."));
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
type Statement = Omit<MyChargesResponse, "charges"> & { charges: OwnCharge[]; balance?: OwnerBalance; ways?: WaysToPay; notices?: MyNotice[] };
const { data: statement, status, error: statementError, refresh } = await useAsyncData(
  `member-payments-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value || !memberId.value) return { charges: [] as OwnCharge[], credit: 0, quickbooks_leads: false } as Statement;
    return await $fetch<Statement>("/api/org/money/my-charges", { query: { orgId: selectedOrgId.value } });
  },
  { watch: [selectedOrgId, memberId], server: false }
);
const requests = computed(() => statement.value?.charges ?? []);
// The three balance lines (§5A), from the same read: at the desk on the right, else after what's due.
const balance = computed(() => statement.value?.balance ?? null);
const toldCents = computed(() => (statement.value?.notices ?? []).reduce((s, n) => s + Math.round(n.amount * 100), 0));
const wideQuery = useMediaQuery("(min-width: 1024px)");
const mounted = ref(false);
onMounted(() => (mounted.value = true));
const wide = computed(() => mounted.value && wideQuery.value);
const quickbooksLeads = computed(() => statement.value?.quickbooks_leads === true);
// Community funds the board has opened to owners: balance and progress to target.
// `keptIn`: where its money is kept, in words; never a bank detail (docs/spec-fund-routing.md §7).
interface CommunityFund { id: string; name: string; kind: string; purpose: string | null; balance: number; target: number | null; progress: number | null; keptIn?: KeptIn | null }
const { data: fundsData } = await useAsyncData(
  `member-funds-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return { funds: [] as CommunityFund[] };
    return await $fetch<{ funds: CommunityFund[]; underReviewSentence?: string | null }>("/api/org/funds", { query: { orgId: selectedOrgId.value } }).catch(() => ({ funds: [] as CommunityFund[] }));
  },
  { watch: [selectedOrgId], server: false }
);
const communityFunds = computed(() => (fundsData.value?.funds ?? []).filter((f) => (f as any).status !== "closed"));
// Opening cash not yet in a fund: said, never added to a figure (D-78).
const underReview = computed(() => fundsData.value?.underReviewSentence ?? null);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
// The first read only: the reread after a save keeps the page (docs/spec-saving-state.md).
const pending = useFirstLoad(() => status.value === "idle" || status.value === "pending", () => selectedOrgId.value);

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

// The caller's saved ways to pay (spec §3.5): a section on the right at the
// desk, behind the header's ⋯ on a phone. Empty while QuickBooks leads.
const { data: methodsData, refresh: refreshMethods } = await useAsyncData(
  `member-methods-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value || !memberId.value) return { methods: [] as MyMethod[] };
    return await $fetch<{ methods: MyMethod[] }>("/api/org/money/my-methods", { query: { orgId: selectedOrgId.value } }).catch(() => ({ methods: [] as MyMethod[] }));
  },
  { watch: [selectedOrgId, memberId], server: false }
);
const methods = computed(() => methodsData.value?.methods ?? []);
const methodsOpen = ref(false);
const autopay = ref<{ open: () => void; reload: () => Promise<void>; reveal: () => void; shown: boolean } | null>(null);
// Turned on or off (here or in the pay sheet): the saved list marks its method.
const autopayChanged = useState<number>("autopay-changed", () => 0);
watch(autopayChanged, () => refreshMethods());
const isPhone = usePhoneLayout();
const hasAside = computed(() => requests.value.length > 0 || communityFunds.value.length > 0 || methods.value.length > 0);
const onMethodRemoved = (id: string) => {
  methodsData.value = { methods: methods.value.filter((m) => m.id !== id) };
};

// What's due: bills by unit (docs/spec-payments-owner.md §2.1), the caller's
// own first, then each owner whose billing they manage.
const today = localDay();
const books = computed(() => (statement.value ? payerBooks(statement.value as unknown as MyChargesResponse, today) : []));
const own = computed(() => books.value[0]?.book ?? null);
const chargeById = computed(() => new Map((requests.value || []).map((r) => [String(r.id), r])));
const billSections = computed(() =>
  books.value.flatMap((payer) =>
    payer.book.groups.map((g) => ({
      key: `${payer.payerKey}|${g.unitId ?? "-"}|${g.bills[0]?.pinned ? "pinned" : ""}`,
      payerKey: payer.payerKey,
      // A managed owner's bills name them; the caller's own name a unit only when there are several.
      heading: payer.name ? `For ${[payer.name.split(" · ")[0], g.unitLabel].filter(Boolean).join(" · ")}` : payer.book.byUnit && !g.bills[0]?.pinned ? (g.unitLabel ?? "Your account") : null,
      bills: g.bills,
    })),
  ),
);
const paid = computed(() =>
  (requests.value || []).filter((r) => r.status === "paid")
);

// --- Payment plans (docs/spec-payment-plans.md §8.1) ---------------------
const asResponse = computed(() => statement.value as unknown as MyChargesResponse | null);
const plans = computed(() => ownerPlans(asResponse.value?.plans, today));
/** "For Jane Smith · Unit 4B" on a managed owner's plan; "Unit 202" when the caller has more than one home. */
const planHeading = (p: PlanView) => planCardHeading(p, asResponse.value, books.value);
const isOwnPlan = (p: PlanView) => !books.value.some((b) => b.payerKey !== "self" && b.payerKey === p.member.id);
// Offered once per home, under its first past-due bill group.
const offers = computed(() => planOffers(asResponse.value, books.value, today));
const offerFor = (s: { payerKey: string; bills: Bill[] }) =>
  offers.value.find((o) => o.payerKey === s.payerKey && s.bills.some((b) => !b.pinned && b.unitId === o.unitId)) ?? null;
const askingPlan = ref<PlanOfferPlace | null>(null);

const STATE: Record<BillState, { tone: "bad" | "warn" | "neutral" | "info" | "good"; label: string }> = {
  overdue: { tone: "bad", label: "Overdue" },
  due: { tone: "warn", label: "Due" },
  upcoming: { tone: "neutral", label: "Upcoming" },
  on_its_way: { tone: "info", label: ON_ITS_WAY_LABEL },
  covered: { tone: "good", label: "Covered by your credit" },
  not_online: { tone: "neutral", label: "Not paid online" },
};
const firstCharge = (b: Bill) => chargeById.value.get(b.lines[0]!.chargeId);
const daysLate = (due: string) => Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
const billMeta = (b: Bill): string => {
  const parts: string[] = [];
  const day = formatCalendarDay(b.dueDate, { month: "short", day: "numeric" }, "");
  if (b.pinned) parts.push("Always paid first");
  else if (!day) parts.push("No due date");
  else parts.push(b.dueDate === today ? "Due today" : `Due ${day}`);
  if (b.state === "overdue" && b.dueDate && daysLate(b.dueDate) > 0) parts.push(daysLate(b.dueDate) === 1 ? "1 day late" : `${daysLate(b.dueDate)} days late`);
  const part = b.lines.length === 1 ? b.lines[0] : undefined;
  if (part?.ofCents) parts.push(`${currency((part.owesCents + part.creditCents) / 100)} of ${currency(part.ofCents / 100)} left`);
  const credit = b.lines.reduce((sum, l) => sum + l.creditCents, 0);
  if (credit > 0 && b.state !== "covered") parts.push(`Covered ${currency(credit / 100)} by credit`);
  const first = firstCharge(b);
  if ((first as { held_by_plan?: boolean } | undefined)?.held_by_plan) parts.push("In your plan ask: no late fee while the board decides");
  if (first?.source === "quickbooks") parts.push("From QuickBooks");
  else if (first?.counted === false) parts.push("Before QuickBooks, not counted");
  return parts.join(" · ");
};
// Several lines: what each is, and how much.
const billLines = (b: Bill) => (b.lines.length > 1 ? b.lines.map((l) => `${l.label} ${currency(l.owesCents / 100)}`).join(" · ") : "");
const billAmount = (b: Bill) => currency(b.owesCents / 100);
// A bill with nothing to pay online opens its charge's page instead of the sheet.
const opensSheet = (b: Bill) => b.chargeIds.length > 0 && b.state !== "covered";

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
    receiptHref: receiptHref(tx.id),
    chargeId: typeof tx.payment_request === "object" ? tx.payment_request?.id ?? null : tx.payment_request ?? null,
  })),
  ...paid.value.filter((r) => !covered.value.has(String(r.id))).map((r) => ({
    id: `req-${r.id}`,
    description: r.for_owner ? `${r.title} · ${forOwnerWords(r.for_owner)}` : r.title,
    date: r.paid_at,
    amount: num(r.amount),
    receiptHref: null,
    chargeId: r.id,
  })),
].sort((a, b) => (Date.parse(b.date ?? "") || 0) - (Date.parse(a.date ?? "") || 0)));

const historyColumns = [
  { key: "description", label: "Description" },
  { key: "date", label: "Date" },
  { key: "amount", label: "Amount", align: "right" as const, class: "tabular-nums" },
  { key: "receiptHref", label: "Receipt", align: "right" as const },
];
// One payment, two lines: what and how much, then when (and a receipt link if
// Stripe issued one). As a labelled card per cell it took four rows a payment
// on a phone, each with "Receipt —" for every payment made offline.
// A transaction's receipt is drawn by the server (spec-payments-owner §5.3).
const historyStack = { primary: "description", end: "amount", meta: ["date", "receiptHref"], bare: ["date", "receiptHref"] };

// --- Pay flow -----------------------------------------------------------
// The same pay sheet Home opens. The header pays everything that is due; a bill
// row opens it with only that bill ticked.
const paying = ref<{ focusChargeId: string | null; payerKey: string; planId?: string | null } | null>(null);
const payOffPlan = (planId: string) => {
  paying.value = { focusChargeId: null, payerKey: planBillKeys(books.value, planId)?.payerKey ?? "self", planId };
};
const payBill = (bill: Bill) => {
  paying.value = { focusChargeId: bill.chargeIds[0] ?? null, payerKey: bill.payerKey };
};
// The balance as the header's facts sentence: "$610.00 due now · $400.00
// upcoming · $40.00 credit". A prop, so it updates when the charges arrive.
const balanceFacts = computed<Fact[]>(() => {
  const book = own.value;
  if (!book) return [];
  const facts: Fact[] = [];
  const late = allBills(book).some((b) => b.state === "overdue");
  if (book.dueNowCents > 0) facts.push({ value: currency(book.dueNowCents / 100), noun: "due now", tone: late ? "bad" : undefined });
  if (book.upcomingCents > 0) facts.push({ value: currency(book.upcomingCents / 100), noun: "upcoming" });
  if (book.creditCents > 0) facts.push({ value: currency(book.creditCents / 100), noun: "credit on your account" });
  return facts;
});
// The header's one filled action pays what is due, the amount on it (before the fee).
const headerPay = computed<SplitItem | undefined>(() => {
  const book = own.value;
  const cents = book ? tickedOwesCents(book, book.defaultTicked) : 0;
  return cents > 0
    ? { label: `Pay ${currency(cents / 100)}`, icon: "heroicons:credit-card", testid: "payments-header-pay", onSelect: () => { paying.value = { focusChargeId: null, payerKey: "self" }; } }
    : undefined;
});
// The statement moved behind the header's ⋯ (calm shell: one filled action).
const headerMore = computed<HeaderMoreItem[]>(() => [
  ...(requests.value.length && memberId.value
    ? [{ label: statementBusy.value ? "Making statement…" : "Download statement", icon: "lucide:file-down", testid: "payments-statement", onSelect: () => { if (!statementBusy.value) void saveStatement(); } }]
    : []),
  // Spec §2.3: to the autopay card, when the member can have autopay.
  ...(autopay.value?.shown
    ? [{ label: "Autopay", icon: "lucide:repeat", testid: "payments-autopay", onSelect: () => autopay.value?.reveal() }]
    : []),
  ...(isPhone.value && methods.value.length
    ? [{ label: "Saved payment methods", icon: "lucide:wallet-cards", testid: "payments-methods", onSelect: () => { methodsOpen.value = true; } }]
    : []),
]);
// The sheet says `paid` once the webhook has booked the payment (2.6), so one
// read shows it. The same webhook saves the method, so the list is read with them.
const handlePaymentSuccess = () => { refresh(); refreshMethods(); void autopay.value?.reload(); };

// Back from a Stripe redirect (3DS, a bank sign-in): say how it went, then clear
// Stripe's query so a reload does not say it again.
const returned = useRoute();
onMounted(async () => {
  const status = returned.query.redirect_status;
  if (!status && !returned.query.payment_success) return;
  if (status === "failed") toast.error("The payment did not go through. Nothing was charged.");
  else toast.success(status === "processing" ? "Your payment is being processed." : "Payment received.");
  const intent = typeof returned.query.payment_intent === "string" ? returned.query.payment_intent : null;
  await navigateTo({ path: returned.path }, { replace: true });
  if (status !== "failed" && intent && selectedOrgId.value) await waitForBooking(selectedOrgId.value, intent);
  handlePaymentSuccess();
});

// --- Formatting ---------------------------------------------------------
const currency = (value?: number | null) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value || 0);

// A due date is a calendar day, shown as written (core/shared/calendar-day.ts).
const formatDate = (date?: string | null) => formatCalendarDay(date, { year: "numeric", month: "long", day: "numeric" }, "No due date");
// "Kept in its own savings account · last arrived Dec 8"; the year only when it is not this one.
const keptInLine = (k: KeptIn) => {
  if (!k.date) return k.text;
  const year = k.date.slice(0, 4) === String(new Date().getFullYear()) ? undefined : ("numeric" as const);
  return `${k.text} · ${k.dateLabel} ${formatCalendarDay(k.date, { month: "short", day: "numeric", year }, "")}`;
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
        <template #actions><GuidePanel screen="owner-pay" /></template>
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

      <!-- Desk: what's due and the history on the left, the rest on the right. -->
      <div v-else :class="hasAside ? 'space-y-6 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-6 lg:space-y-0' : ''">
        <div class="min-w-0 space-y-6">
        <AppEmptyState
          v-if="statementError"
          icon="lucide:circle-alert"
          title="Your balance could not be loaded."
          data-testid="payments-error"
        >
          <template #actions>
            <AppButton variant="outline" @click="refresh()">Try Again</AppButton>
          </template>
        </AppEmptyState>
        <AppEmptyState
          v-else-if="!requests?.length"
          icon="lucide:circle-check"
          title="You're all caught up"
          description="You have no charges from your community right now."
        />

        <!-- Payment plans: asked, running, and just over. -->
        <section v-if="plans.length" class="space-y-3" data-testid="payment-plans">
          <PaymentPlanCard
            v-for="p in plans"
            :key="p.id"
            :plan="p"
            :org-id="selectedOrgId"
            :today="today"
            :heading="planHeading(p)"
            :own-plan="isOwnPlan(p)"
            :autopay-on="(statement as any)?.autopay?.on === true"
            :payable="!quickbooksLeads && !!planBillKeys(books, p.id)"
            :can-withdraw="p.status === 'asked'"
            :demo="(statement as any)?.demo === true"
            @changed="refresh()"
            @pay-off="payOffPlan"
          />
        </section>

        <PaymentMyWays
          v-if="statement?.ways && selectedOrgId"
          :org-id="selectedOrgId"
          :ways="statement.ways"
          :notices="statement.notices"
          :demo="statement.demo"
          @changed="refresh()"
        />

        <section v-if="billSections.length" class="space-y-3" data-testid="whats-due">
          <h2 class="type-section">What's due</h2>
          <div v-for="s in billSections" :key="s.key" class="space-y-2" data-testid="bill-group">
            <p v-if="s.heading" class="type-micro t-text-muted px-1" data-testid="bill-group-heading">{{ s.heading }}</p>
            <AppGroupedList>
              <!-- allow-raw-button: a whole bill row opens the pay sheet -->
              <component
                :is="opensSheet(b) ? 'button' : NuxtLink"
                v-for="b in s.bills"
                :key="b.key"
                v-bind="opensSheet(b) ? { type: 'button' } : { to: chargePath(b.lines[0]!.chargeId) }"
                class="ios-press flex min-h-11 w-full items-start gap-3 px-4 py-3 text-left"
                :data-bill="b.key"
                data-record-row
                :data-testid="opensSheet(b) ? 'payments-bill' : 'payments-charge-link'"
                @click="opensSheet(b) && payBill(b)"
              >
                <span class="min-w-0 flex-1">
                  <span class="type-card block">{{ b.title }}</span>
                  <span v-if="billLines(b)" class="type-meta block">{{ billLines(b) }}</span>
                  <span class="mt-1 flex flex-wrap items-center gap-x-2">
                    <AppStatusDot :tone="STATE[b.state].tone" :label="STATE[b.state].label" />
                    <span class="type-meta">{{ billMeta(b) }}</span>
                  </span>
                  <span v-if="b.state === 'on_its_way'" class="type-meta block" data-testid="payment-on-its-way">Your bank payment is clearing. It usually takes a few business days.</span>
                </span>
                <span class="type-card shrink-0 tabular-nums">{{ billAmount(b) }}</span>
                <Icon name="lucide:chevron-right" class="mt-0.5 size-4 shrink-0 t-text-muted" />
              </component>
            </AppGroupedList>
            <AppButton
              v-if="offerFor(s)"
              variant="link"
              class="h-auto min-h-11 whitespace-normal px-1 py-0 text-left"
              data-testid="payments-ask-plan"
              @click="askingPlan = offerFor(s)"
            >
              Can't pay it all? Ask for a payment plan
            </AppButton>
          </div>
        </section>

        <!-- Autopay (spec-payments-owner §4.3): nothing for those who cannot have it. -->
        <PaymentAutopayCard ref="autopay" :org-id="selectedOrgId" @changed="refreshMethods()" />

        <!-- Your balance (§5A): three lines, and My account under them. -->
        <section v-if="balance && requests.length && !wide" class="space-y-3" data-testid="your-balance">
          <h2 v-if="balance.everCharged" class="type-section">Your balance</h2>
          <PaymentBalanceLines :told-cents="toldCents" :balance="balance" :href="buildOrgPath('/payments/account')" compact>
            <AppGroupedRow :to="buildOrgPath('/payments/account')" title="My account" meta="Statements and receipts" data-testid="payments-my-account" />
          </PaymentBalanceLines>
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
              <template #cell-receiptHref="{ value }">
                <a
                  v-if="value"
                  :href="value as string"
                  target="_blank"
                  rel="noopener"
                  @click.stop
                  class="inline-flex items-center gap-1 t-text-accent underline-offset-2 hover:underline"
                >
                  View Receipt <Icon name="lucide:external-link" class="h-3.5 w-3.5" />
                </a>
              </template>
            </AppDataTable>
          </div>
        </section>
        </div>

      <div v-if="hasAside" class="space-y-6 lg:sticky lg:top-20">
      <!-- Your balance (§5A): three lines, and My account under them. -->
      <section v-if="balance && requests.length && wide" class="space-y-3" data-testid="your-balance">
        <h2 v-if="balance.everCharged" class="type-section">Your balance</h2>
        <PaymentBalanceLines :told-cents="toldCents" :balance="balance" :href="buildOrgPath('/payments/account')" compact>
          <AppGroupedRow :to="buildOrgPath('/payments/account')" title="My account" meta="Statements and receipts" data-testid="payments-my-account" />
        </PaymentBalanceLines>
      </section>
      <!-- A phone reaches these through the header's ⋯. -->
      <section v-if="methods.length" class="hidden space-y-3 md:block" data-testid="saved-methods">
        <h2 class="type-section">Saved payment methods</h2>
        <AppGroupedList>
          <AppGroupedRow
            button
            :title="methods.length === 1 ? savedMethodName(methods[0]!) : `${methods.length} saved methods`"
            meta="See or remove them"
            data-testid="saved-methods-manage"
            @click="methodsOpen = true"
          />
        </AppGroupedList>
      </section>

      <!-- Community funds the board has opened to owners (docs/spec-funds.md Q1) -->
      <section v-if="communityFunds.length" class="space-y-3" data-testid="community-funds">
        <h2 class="type-section">Community funds</h2>
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
          <div v-for="f in communityFunds" :key="f.id" class="ios-card p-5 space-y-2" :data-fund="f.id">
            <div class="flex items-start justify-between gap-3">
              <h3 class="font-semibold t-text min-w-0">{{ f.name }}</h3>
              <p class="text-lg font-semibold tabular-nums t-text shrink-0"><BankBalanceAmount :amount="f.balance" /></p>
            </div>
            <p v-if="f.purpose" class="text-sm t-text-muted">{{ f.purpose }}</p>
            <div v-if="f.target" class="space-y-1">
              <div class="w-full bg-black/[0.06] dark:bg-white/[0.08] rounded-full h-2">
                <div class="bg-blue-600 h-2 rounded-full" :style="{ width: `${Math.max(0, Math.min(100, (f.progress ?? 0) * 100))}%` }" />
              </div>
              <p class="text-xs t-text-muted tabular-nums">{{ currency(f.balance) }} of {{ currency(f.target) }} goal</p>
            </div>
            <p v-if="f.keptIn" class="type-meta" data-testid="fund-kept-in">{{ keptInLine(f.keptIn) }}</p>
          </div>
        </div>
        <p v-if="underReview" class="type-meta px-1" data-testid="funds-under-review">{{ underReview }}</p>
        <BankOwnerBalances v-if="selectedOrgId" :org-id="selectedOrgId" />
      </section>
      </div>
      </div>

      <HomePaySheet
        :open="!!paying"
        :focus-charge-id="paying?.focusChargeId"
        :payer-key="paying?.payerKey"
        :plan-id="paying?.planId"
        @close="paying = null"
        @paid="handlePaymentSuccess"
        @asked="refresh()"
      />
      <PaymentPlanAskSheet
        v-if="askingPlan"
        :open="true"
        :org-id="selectedOrgId"
        :unit-id="askingPlan.unitId"
        :member-id="askingPlan.memberId"
        :own-home="!askingPlan.memberId"
        :demo="(statement as any)?.demo === true"
        @asked="refresh()"
        @withdrawn="refresh()"
        @update:open="(v: boolean) => !v && (askingPlan = null)"
      />
      <PaymentSavedMethodsSheet :open="methodsOpen" :org-id="selectedOrgId" :methods="methods" @close="methodsOpen = false" @removed="onMethodRemoved" />
    </PageContainer>
  </div>
</template>
