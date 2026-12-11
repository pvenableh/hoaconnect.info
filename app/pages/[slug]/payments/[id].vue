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
import type { PaymentRequest } from "#core/types/directus";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { num, owed } from "#core/shared/home/glances";
import {
  chargeHome,
  chargeReceipt,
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
const due = computed(() => (charge.value ? owed(charge.value as any) : 0));
const home = computed(() => (charge.value ? chargeHome(charge.value as Parameters<typeof chargeHome>[0]) : null));
const typeTag = computed(() => (charge.value ? chargeTypeTag(charge.value as any) : null));
const period = computed(() => {
  const c = charge.value;
  if (!c?.period_start || !c.period_end) return null;
  return `${formatDate(c.period_start)} – ${formatDate(c.period_end)}`;
});

const title = computed(() => charge.value?.title || "Charge");

// --- Pay: Home's pay sheet, the same one Pay opens ----------------------
const payingId = ref<string | null>(null);
// Stripe confirms by webhook; read again shortly after to pick up the status.
const handlePaid = () => setTimeout(() => refresh(), 1500);

const printReceipt = () => window.print();

// --- Formatting ---------------------------------------------------------
const currency = (value?: number | string | null) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(num(value));
// A due date is a calendar day, shown as written (core/shared/calendar-day.ts).
const formatDate = (d?: string | null) => formatCalendarDay(d, { year: "numeric", month: "long", day: "numeric" });
const statusLabel = (r: ChargeRow) => (isWaivedRow(r) ? "Waived" : chargeStatusLabel(r as any));
const statusClass = (r: ChargeRow) =>
  chargeStatusLabel(r as any) === "Upcoming" ? "t-bg-subtle t-text-secondary" : chargeStatusClass(r as any);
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
                <template v-else>Due {{ formatDate(charge.due_date) }}</template>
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
            <span
              class="inline-flex shrink-0 px-2 py-0.5 rounded-md text-xs font-medium"
              :class="statusClass(charge)"
              data-testid="charge-status"
            >{{ statusLabel(charge) }}</span>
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

        <!-- Receipt: the one part that prints. -->
        <section v-if="receipt" class="space-y-3" data-receipt data-testid="charge-receipt">
          <div class="flex items-center justify-between gap-3">
            <h2 class="type-section">Receipt</h2>
            <AppButton variant="outline" size="sm" class="rounded-md print:hidden" data-testid="charge-print" @click="printReceipt">
              <Icon name="lucide:printer" class="mr-1.5 h-4 w-4" /> Print receipt
            </AppButton>
          </div>
          <div class="ios-card p-5">
            <p v-if="orgName" class="font-semibold t-text">{{ orgName }}</p>
            <p class="text-sm t-text-muted">Payment receipt</p>
            <dl class="mt-4 divide-y divide-black/[0.06] dark:divide-white/[0.08] text-sm">
              <div class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">For</dt>
                <dd class="t-text text-right">{{ charge.title }}</dd>
              </div>
              <div v-if="charge.fundName" class="flex justify-between gap-4 py-2" data-testid="charge-fund">
                <dt class="t-text-muted">Fund</dt>
                <dd class="t-text text-right">{{ charge.fundName }}</dd>
              </div>
              <div v-if="home" class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Home</dt>
                <dd class="t-text text-right">{{ home }}</dd>
              </div>
              <div class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Paid on</dt>
                <dd class="t-text text-right">{{ formatDate(receipt.paidOn) }}</dd>
              </div>
              <div class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Amount</dt>
                <dd class="t-text text-right font-semibold tabular-nums">{{ currency(receipt.amount) }}</dd>
              </div>
              <div class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Method</dt>
                <dd class="t-text text-right">{{ receipt.method }}</dd>
              </div>
              <div v-if="receipt.paidBy" class="flex justify-between gap-4 py-2" data-testid="charge-paid-by">
                <dt class="t-text-muted">Paid by</dt>
                <dd class="t-text text-right">{{ receipt.paidBy }}</dd>
              </div>
              <div class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Reference</dt>
                <dd class="t-text text-right font-mono text-xs break-all">{{ receipt.reference }}</dd>
              </div>
            </dl>
            <a
              v-if="receipt.receiptUrl"
              :href="receipt.receiptUrl"
              target="_blank"
              rel="noopener"
              class="mt-3 inline-flex items-center gap-1 text-sm t-text-accent underline-offset-2 hover:underline print:hidden"
            >
              Card receipt from Stripe <Icon name="lucide:external-link" class="h-3.5 w-3.5" />
            </a>
          </div>
        </section>

        <!-- What it is -->
        <section class="space-y-3 print:hidden">
          <h2 class="type-section">Details</h2>
          <div class="ios-card p-5">
            <p v-if="charge.description" class="text-sm t-text mb-3">{{ charge.description }}</p>
            <dl class="divide-y divide-black/[0.06] dark:divide-white/[0.08] text-sm">
              <div v-if="home" class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Home</dt>
                <dd class="t-text text-right">{{ home }}</dd>
              </div>
              <div class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Amount</dt>
                <dd class="t-text text-right tabular-nums">{{ currency(charge.amount) }}</dd>
              </div>
              <div class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Due</dt>
                <dd class="t-text text-right">{{ formatDate(charge.due_date) }}</dd>
              </div>
              <div v-if="period" class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Covers</dt>
                <dd class="t-text text-right">{{ period }}</dd>
              </div>
              <div v-if="typeTag" class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Type</dt>
                <dd class="t-text text-right">{{ typeTag }}</dd>
              </div>
              <div v-if="charge.request_type === 'late_fee' && charge.source_id" class="flex justify-between gap-4 py-2">
                <dt class="t-text-muted">Late on</dt>
                <dd class="text-right">
                  <NuxtLink :to="buildOrgPath(`/payments/${charge.source_id}`)" class="t-text-accent underline-offset-2 hover:underline">
                    The charge it was added to
                  </NuxtLink>
                </dd>
              </div>
            </dl>
          </div>
        </section>

        <!-- Late fees it drew -->
        <section v-if="lateFees.length" class="space-y-3 print:hidden" data-testid="charge-late-fees">
          <h2 class="type-section">Late fees</h2>
          <div class="ios-card divide-y divide-black/[0.06] dark:divide-white/[0.08]">
            <NuxtLink
              v-for="fee in lateFees"
              :key="fee.id"
              :to="buildOrgPath(`/payments/${fee.id}`)"
              class="flex items-center justify-between gap-3 px-5 py-3 hover:t-bg-subtle"
            >
              <div class="min-w-0">
                <p class="t-text text-sm font-medium truncate">{{ fee.title }}</p>
                <span class="inline-flex mt-1 px-2 py-0.5 rounded-md text-xs font-medium" :class="statusClass(fee)">{{ statusLabel(fee) }}</span>
                <p v-if="!isWaivedRow(fee) && note(fee)" class="text-xs t-text-muted mt-1">{{ note(fee) }}</p>
              </div>
              <span class="t-text text-sm tabular-nums shrink-0">{{ currency(fee.amount) }}</span>
            </NuxtLink>
          </div>
        </section>

        <!-- Payments recorded against it -->
        <section class="space-y-3 print:hidden" data-testid="charge-payments">
          <h2 class="type-section">Payments</h2>
          <div v-if="payments.length" class="ios-card divide-y divide-black/[0.06] dark:divide-white/[0.08]">
            <div v-for="p in payments" :key="p.id" class="flex items-center justify-between gap-3 px-5 py-3">
              <div class="min-w-0">
                <p class="t-text text-sm font-medium">{{ paymentMethodLabel(p) }}</p>
                <p class="t-text-muted text-xs">
                  {{ formatCalendarDay(p.date_created, { year: "numeric", month: "long", day: "numeric" }) }}
                  · <span class="font-mono break-all">{{ paymentReference(p) }}</span>
                </p>
                <p v-if="p.paid_by" class="t-text-muted text-xs" data-testid="charge-payment-by">Paid by {{ p.paid_by }}</p>
                <!-- Autopay pays every open charge in one payment: its amount is all of them. -->
                <p v-if="(p.covers ?? 1) > 1" class="t-text-muted text-xs" data-testid="charge-payment-covers">
                  One payment for {{ p.covers }} charges
                </p>
              </div>
              <span class="t-text text-sm font-medium tabular-nums shrink-0">{{ currency(p.amount) }}</span>
            </div>
          </div>
          <p v-else class="text-sm t-text-muted">No payments recorded against this charge yet.</p>
        </section>
      </template>

      <HomePaySheet :charge-id="payingId" @close="payingId = null" @paid="handlePaid" />
    </PageContainer>
  </div>
</template>

<style>
/* Print receipt: only the receipt prints, on plain paper. Visibility (not
   display) so the app's chrome keeps its box and the receipt can be lifted to
   the top of the page (fixed: no ancestor's box to land in). */
@media print {
  body * {
    visibility: hidden;
  }
  [data-receipt],
  [data-receipt] * {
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
