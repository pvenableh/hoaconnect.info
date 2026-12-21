<!--
  One charge, as the resident who owes it reads it (/[slug]/payments/:id),
  opened from a row on Pay. What it is for, the home, the amount, the due day,
  the status Pay and Home show (chargeStatusLabel), the late fees it drew, the
  payments recorded against it and, once paid, a receipt that prints clean.

  One server read (GET /api/org/money/my-charges/:id), scoped as the Pay list
  is: this community, the caller's own rows. It also brings what a member's
  token cannot read: the board's waivers on the charge (kind, state, amount,
  decided date only) and an autopay payment that covers it but is linked to
  another charge. A board member opening someone else's charge here finds
  nothing; they read it from Charges. Paying reuses Home's pay sheet: no
  second payment flow.
-->
<script setup lang="ts">
import type { WaysToPay } from "#core/shared/payments/ways";
import type { MyNotice } from "~/components/Payment/MyWays.vue";
import type { PaymentRequest } from "#core/types/directus";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { num, owed } from "#core/shared/home/glances";
import {
  chargeHome,
  chargeReceipt,
  isMovedToPlan,
  isWaived,
  paymentMethodLabel,
  paymentReference,
  waiverNote,
  type ChargeApprovalView,
  type DetailCharge,
  type DetailPayment,
} from "#core/shared/billing/charge-detail";
import { forOwnerWords, type ChargeForOwner } from "#core/shared/billing/managed";
import { ON_ITS_WAY_LABEL } from "#core/shared/billing/pending-payments";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

type ChargeRow = PaymentRequest & DetailCharge & { fundName?: string | null };

const route = useRoute();
const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId, currentOrg } = await useSelectedOrg();

const chargeId = computed(() => String(route.params.id));
const orgName = computed(() => (currentOrg.value?.organization as { name?: string } | undefined)?.name ?? "");

interface ChargeDetail {
  charge: ChargeRow;
  lateFees: ChargeRow[];
  payments: DetailPayment[];
  approvals: ChargeApprovalView[];
  /** The member's held credit; the pay sheet nets the part this charge takes. */
  credit?: number;
  /** Set when the reader manages this charge for the unit's owner. */
  for_owner?: ChargeForOwner;
  /** QuickBooks leads this community: no charge is paid online (spec-quickbooks.md Decided 12). */
  quickbooks_leads?: boolean;
  /** Ways to pay the household's bill (spec-payment-options §6.3); absent while the flag is off. */
  ways?: WaysToPay;
  notices?: MyNotice[];
}

const { data: detail, status, refresh } = await useAsyncData(
  `member-charge-${chargeId.value}`,
  async (): Promise<ChargeDetail | null> => {
    if (!selectedOrgId.value) return null;
    try {
      return await $fetch<ChargeDetail>(`/api/org/money/my-charges/${encodeURIComponent(chargeId.value)}`, {
        query: { orgId: selectedOrgId.value },
      });
    } catch (e) {
      // Not theirs, gone, or a draft: the page says "Charge not found".
      if ((e as { statusCode?: number })?.statusCode === 404) return null;
      throw e;
    }
  },
  { watch: [selectedOrgId, chargeId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const charge = computed(() => detail.value?.charge ?? null);
const lateFees = computed(() => detail.value?.lateFees ?? []);
const payments = computed(() => detail.value?.payments ?? []);
const approvals = computed(() => detail.value?.approvals ?? []);
const receipt = computed(() => (charge.value ? chargeReceipt(charge.value, payments.value) : null));
const note = (r: ChargeRow) => waiverNote(r, approvals.value);
const open = computed(() => !!charge.value && isOpenCharge(charge.value as any));
// Mirrored from QuickBooks: paid there, so no Pay button (spec-quickbooks.md Q3).
const mirrored = computed(() => (charge.value as { source?: string | null } | null)?.source === "quickbooks");
// While QuickBooks leads, a charge made here before connecting is not paid online either (Decided 12).
const leads = computed(() => detail.value?.quickbooks_leads === true);
// A bank payment on it still clearing (spec-payments-exact §3): "On its way", no second payment.
const onItsWay = computed(() => (charge.value as { on_its_way?: boolean } | null)?.on_its_way === true);
const payable = computed(() => !mirrored.value && !onItsWay.value && (charge.value as { payable?: boolean } | null)?.payable !== false);
// Waived in full: the stored waiver link, or an approved waiver on a canceled charge.
const isWaivedRow = (r: ChargeRow) => isWaived(r) || (r.status === "canceled" && note(r) === "Waived by the board");
const waived = computed(() => !!charge.value && isWaivedRow(charge.value));
// Closed by a payment plan (spec-payment-plans §8.1): owed in the plan's payments now, not canceled.
const movedToPlan = computed(() => !!charge.value && isMovedToPlan(charge.value));
const movedPart = computed(() => (charge.value && !movedToPlan.value && charge.value.moved_to_plan ? charge.value.moved_to_plan : null));
const due = computed(() => (charge.value ? owed(charge.value as any) : 0));
const home = computed(() => (charge.value ? chargeHome(charge.value as Parameters<typeof chargeHome>[0]) : null));
// A plan payment's title names it; its stored type ("Other" for a fob fee moved in) would mislead.
const typeTag = computed(() => (charge.value && (charge.value as { source?: string | null }).source !== "plan" ? chargeTypeTag(charge.value as any) : null));
const period = computed(() => {
  const c = charge.value;
  if (!c?.period_start || !c.period_end) return null;
  return `${formatDate(c.period_start)} – ${formatDate(c.period_end)}`;
});

const title = computed(() => charge.value?.title || "Charge");

// --- Pay: Home's pay sheet, the same one Pay opens ----------------------
const payingId = ref<string | null>(null);
// Stripe confirms by webhook; read again shortly after to pick up the status.
// The sheet says `paid` once the webhook has booked it (2.6).
const handlePaid = () => refresh();

const printReceipt = () => window.print();

// --- Formatting ---------------------------------------------------------
const currency = (value?: number | string | null) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(num(value));
// A due date is a calendar day, shown as written (core/shared/calendar-day.ts).
const formatDate = (d?: string | null) => formatCalendarDay(d, { year: "numeric", month: "long", day: "numeric" });
const statusLabel = (r: ChargeRow) => (isWaivedRow(r) ? "Waived" : isMovedToPlan(r) ? "In payment plan" : chargeStatusLabel(r as any));
const statusTone = (r: ChargeRow) => (isWaivedRow(r) || isMovedToPlan(r) ? "neutral" : chargeStatusTone(r as any));
// AppGroupedRow's dot speaks ok / warn / bad / neutral.
const dotOf = (r: ChargeRow) => ({ good: "ok", warn: "warn", bad: "bad", neutral: "neutral" } as const)[statusTone(r)];
// One line under the method: the day, the reference, who paid, and, for an
// autopay payment that paid every open charge at once, how many it covered.
const paymentMeta = (p: DetailPayment) =>
  [
    formatCalendarDay(p.date_created, { year: "numeric", month: "long", day: "numeric" }),
    paymentReference(p),
    p.paid_by ? `Paid by ${p.paid_by}` : null,
    (p.covers ?? 1) > 1 ? `One payment for ${p.covers} charges` : null,
  ].filter(Boolean).join(" · ");
</script>

<template>
  <div class="ui-kit min-h-screen t-bg">
    <PageContainer class="space-y-6">
      <AppPageHeader :title="title" :back-to="buildOrgPath('/payments')" back-label="Payments" />

      <div v-if="pending" class="space-y-3" aria-busy="true">
        <div class="ios-card p-5 space-y-3">
          <div class="river-skeleton h-8 w-1/3" />
          <div class="river-skeleton h-3 w-1/2" />
          <div class="river-skeleton h-10 w-28 rounded-full" />
        </div>
      </div>

      <AppEmptyState
        v-else-if="!charge"
        icon="lucide:receipt"
        title="Charge not found"
        description="It may have been withdrawn, or it belongs to another household."
      >
        <AppButton variant="outline" as-child>
          <NuxtLink :to="buildOrgPath('/payments')">Back to Payments</NuxtLink>
        </AppButton>
      </AppEmptyState>

      <template v-else>
        <!-- The work first: what is owed and Pay, or that it is settled. -->
        <section class="ios-card p-5 print:hidden" data-testid="charge-summary">
          <div class="flex items-start justify-between gap-4">
            <div class="min-w-0">
              <p class="text-3xl font-bold tabular-nums t-text" data-testid="charge-amount">
                {{ currency(open ? due : charge.amount) }}
              </p>
              <p v-if="open && num(charge.amount_paid) > 0" class="text-sm t-text-muted tabular-nums">
                {{ currency(charge.amount_paid) }} paid of {{ currency(charge.amount) }}
              </p>
              <p class="text-sm t-text-muted mt-1">
                <template v-if="receipt">Paid {{ formatDate(receipt.paidOn) }}</template>
                <template v-else-if="waived">Waived by the board</template>
                <template v-else-if="movedToPlan">Moved to your payment plan</template>
                <template v-else>Due {{ formatDate(charge.due_date) }}</template>
              </p>
              <p v-if="charge.installment" class="text-sm t-text-secondary mt-1" data-testid="charge-plan-part">
                Part of payment {{ charge.installment.n }} of {{ charge.installment.of }}, {{ currency(charge.installment.amount) }} in all
              </p>
              <p v-if="movedPart" class="text-sm t-text-secondary mt-1" data-testid="charge-plan-moved">
                {{ currency(movedPart) }} moved to your payment plan
              </p>
              <p v-if="detail?.for_owner" class="text-sm t-text-secondary mt-0.5" data-testid="charge-for-owner">{{ forOwnerWords(detail.for_owner) }}</p>
              <p v-if="charge.fundName" class="text-xs t-text-muted mt-0.5" data-testid="charge-fund-line">For the {{ charge.fundName }} fund</p>
              <p v-if="mirrored" class="text-xs t-text-muted mt-0.5" data-testid="charge-from-quickbooks">From QuickBooks. It is paid there, and your balance updates here.</p>
              <p v-else-if="leads && open" class="text-xs t-text-muted mt-0.5" data-testid="charge-before-quickbooks">Made here before your community moved its invoices to QuickBooks. It is not paid online and not counted in your balance; your community settles it in QuickBooks.</p>
              <!-- An open waiver or move, or what a partial waiver took off. -->
              <p v-if="!waived && note(charge)" class="text-sm t-text-secondary mt-1" data-testid="charge-waiver">
                {{ note(charge) }}
              </p>
            </div>
            <AppStatusDot class="shrink-0" :tone="statusTone(charge)" :label="statusLabel(charge)" data-testid="charge-status" />
          </div>
          <p v-if="open && onItsWay" class="mt-4 inline-flex items-center gap-1 text-sm t-text-secondary" data-testid="charge-on-its-way">
            <Icon name="heroicons:clock" class="h-4 w-4" /> {{ ON_ITS_WAY_LABEL }}: your bank payment is clearing. It usually takes a few business days.
          </p>
          <div v-if="open && payable" class="mt-4">
            <AppButton class="rounded-md w-full sm:w-auto" data-testid="charge-pay" @click="payingId = String(charge.id)">
              <Icon name="heroicons:credit-card" class="mr-2 h-4 w-4" /> {{ (detail?.credit ?? 0) > 0 ? "Pay" : `Pay ${currency(due)}` }}
            </AppButton>
          </div>
        </section>

        <PaymentMyWays
          v-if="open && !onItsWay && detail?.ways && selectedOrgId"
          class="print:hidden"
          :org-id="selectedOrgId"
          :ways="detail.ways"
          :notices="detail.notices"
          :payer="detail.for_owner ? String((charge as any).member?.id ?? '') : null"
          @changed="refresh()"
        />

        <!-- Receipt: the one part that prints. -->
        <section v-if="receipt" class="space-y-3" data-receipt data-testid="charge-receipt">
          <div class="flex items-center justify-between gap-3">
            <h2 class="type-section">Receipt</h2>
            <AppButton variant="outline" size="sm" class="rounded-md print:hidden" data-testid="charge-print" @click="printReceipt">
              <Icon name="lucide:printer" class="mr-1.5 h-4 w-4" /> Print receipt
            </AppButton>
          </div>
          <p class="type-meta px-4">
            <span v-if="orgName" class="font-semibold t-text">{{ orgName }} · </span>Payment receipt
          </p>
          <AppGroupedList as="dl">
            <AppGroupedField label="For" :value="charge.title" />
            <AppGroupedField v-if="charge.fundName" label="Fund" :value="charge.fundName" data-testid="charge-fund" />
            <AppGroupedField v-if="home" label="Home" :value="home" />
            <AppGroupedField label="Paid on" :value="formatDate(receipt.paidOn)" />
            <AppGroupedField label="Amount" :value="currency(receipt.amount)" strong />
            <AppGroupedField label="Method" :value="receipt.method" />
            <AppGroupedField v-if="receipt.paidBy" label="Paid by" :value="receipt.paidBy" data-testid="charge-paid-by" />
            <AppGroupedField label="Reference" :value="receipt.reference" mono />
            <AppGroupedField v-if="receipt.receiptUrl" label="Card receipt" class="print:hidden">
              <a
                :href="receipt.receiptUrl"
                target="_blank"
                rel="noopener"
                class="inline-flex items-center gap-1 t-text-accent underline-offset-2 hover:underline"
              >
                From Stripe <Icon name="lucide:external-link" class="h-3.5 w-3.5" />
              </a>
            </AppGroupedField>
          </AppGroupedList>
        </section>

        <!-- What it is -->
        <section class="space-y-3 print:hidden">
          <h2 class="type-section">Details</h2>
          <p v-if="charge.description" class="text-sm t-text px-1">{{ charge.description }}</p>
          <AppGroupedList as="dl">
            <AppGroupedField v-if="home" label="Home" :value="home" />
            <AppGroupedField label="Amount" :value="currency(charge.amount)" />
            <AppGroupedField label="Due" :value="formatDate(charge.due_date)" />
            <AppGroupedField v-if="period" label="Covers" :value="period" />
            <AppGroupedField v-if="typeTag" label="Type" :value="typeTag" />
            <AppGroupedField v-if="charge.request_type === 'late_fee' && charge.source_id" label="Late on">
              <NuxtLink :to="buildOrgPath(`/payments/${charge.source_id}`)" class="t-text-accent underline-offset-2 hover:underline">
                The charge it was added to
              </NuxtLink>
            </AppGroupedField>
          </AppGroupedList>
        </section>

        <!-- Late fees it drew -->
        <section v-if="lateFees.length" class="space-y-3 print:hidden" data-testid="charge-late-fees">
          <h2 class="type-section">Late fees</h2>
          <AppGroupedList>
            <AppGroupedRow
              v-for="fee in lateFees"
              :key="fee.id"
              :to="buildOrgPath(`/payments/${fee.id}`)"
              :title="fee.title"
              :meta="[statusLabel(fee), !isWaivedRow(fee) ? note(fee) : null].filter(Boolean).join(' · ')"
              :status="dotOf(fee)"
              :status-label="statusLabel(fee)"
              :trailing="currency(fee.amount)"
            />
          </AppGroupedList>
        </section>

        <!-- Payments recorded against it -->
        <section class="space-y-3 print:hidden" data-testid="charge-payments">
          <h2 class="type-section">Payments</h2>
          <AppGroupedList v-if="payments.length">
            <AppGroupedRow
              v-for="p in payments"
              :key="p.id"
              :title="paymentMethodLabel(p)"
              :meta="paymentMeta(p)"
              :trailing="currency(p.amount)"
              data-testid="charge-payment"
            >
              <template #trailing>
                <a
                  :href="`/api/org/money/receipts/${p.id}.pdf?orgId=${selectedOrgId}`"
                  target="_blank"
                  rel="noopener"
                  class="type-meta shrink-0 t-text-accent underline-offset-2 hover:underline"
                  data-testid="charge-payment-receipt"
                >View Receipt</a>
              </template>
            </AppGroupedRow>
          </AppGroupedList>
          <p v-else class="text-sm t-text-muted">No payments recorded against this charge yet.</p>
        </section>
      </template>

      <HomePaySheet :open="!!payingId" :focus-charge-id="payingId" @close="payingId = null" @paid="handlePaid" @asked="handlePaid" />
    </PageContainer>
  </div>
</template>

<style>
/* Print receipt: only the receipt prints, on plain paper. Visibility (not
   display) so the app's chrome keeps its box and the receipt can be lifted to
   the top of the page (fixed: no ancestor's box to land in). */
@media print {
  /* Only while a receipt is on screen: these rules stay loaded after the page is left. */
  body:has([data-receipt]) * {
    visibility: hidden;
  }
  body [data-receipt][data-receipt],
  body [data-receipt][data-receipt] * {
    visibility: visible;
  }
  [data-receipt] {
    position: fixed;
    inset: 0 0 auto 0;
    padding: 1.5rem;
  }
  [data-receipt] .ios-card {
    box-shadow: none;
    background: none;
    border: 1px solid currentColor;
  }
}
</style>
