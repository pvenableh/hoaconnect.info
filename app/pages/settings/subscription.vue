<script setup lang="ts">
// Settings → Subscription. Pricing is FLAT PER BUILDING: the org's unit count
// selects a band and the band's fee is the price (it never multiplies). The page
// reads its quote from /api/org/billing/band and subscribes through
// /api/stripe/subscribe-band — both run the same `planBandCheckout`, so the
// number shown is the number charged. (Phase 9: this page used to list every
// plan and subscribe through the per-plan route, which never saved the org's
// Stripe customer — so a paid subscription never activated the org.)
import { toast } from "vue-sonner";
import { describeGrace } from "#core/shared/transition/grace";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({
  middleware: ["auth"],
  layout: "auth",
});

// Carries the sign-in when the page is drawn on the server; plain $fetch doesn't,
// so opening or refreshing the page would be refused.
const requestFetch = useRequestFetch();
const { user } = useDirectusAuth();
const { currentOrg, selectedOrgId, refreshMemberships } = await useSelectedOrg();

interface Quote {
  available: boolean;
  periodAmount?: number;
  onboardingAmount?: number;
  firstInvoiceCents?: number;
  reason?: "no_band" | "contact_only" | "no_price";
  message?: string;
}
interface BandQuote {
  units: number;
  cycle: "monthly" | "annual";
  band: { slug: string | null; name: string | null; minUnits: number | null; maxUnits: number | null; contactOnly: boolean } | null;
  monthly: Quote;
  annual: Quote;
  ladder: Array<{
    slug: string | null;
    name: string | null;
    minUnits: number | null;
    maxUnits: number | null;
    priceMonthly: number | null;
    priceYearly: number | null;
    contactOnly: boolean;
    current: boolean;
  }>;
}

const { data: quote, pending: quotePending, error: quoteError, refresh: refreshQuote } = await useAsyncData(
  "org-billing-band",
  () =>
    selectedOrgId.value
      ? requestFetch<BandQuote>("/api/org/billing/band", { query: { organizationId: selectedOrgId.value } })
      : Promise.resolve(null),
  { watch: [selectedOrgId] }
);

const interval = ref<"monthly" | "annual">("monthly");
const intervalItems = [
  { value: "monthly", label: "Monthly" },
  { value: "annual", label: "Annual" },
];
/** The interval on show: what a subscriber pays by, else the one picked here. */
const shownInterval = computed(() => (canSubscribe.value ? interval.value : (quote.value?.cycle ?? "monthly")));
const activeQuote = computed<Quote | null>(() => (quote.value ? quote.value[shownInterval.value] : null));

/** Annual saving vs twelve months, from the band's own prices (not a slogan). */
const annualSaving = computed(() => {
  const m = quote.value?.monthly.periodAmount;
  const y = quote.value?.annual.periodAmount;
  if (!m || !y) return null;
  const pct = Math.round((1 - y / (m * 12)) * 100);
  return pct > 0 ? pct : null;
});

const saving = useSaving();
const checkout = ref<{ clientSecret: string; email: string; amountCents: number; planName: string } | null>(null);
const checkoutOpen = computed({
  get: () => !!checkout.value,
  set: (v: boolean) => {
    if (!v) checkout.value = null;
  },
});
const returnUrl = computed(() => (import.meta.client ? `${window.location.origin}/settings/subscription` : undefined));

// The grace window a management transition opens. This page is where the grace
// banner's "Set up billing" sends a board, so it must not greet them with a red
// "Subscription Not Active" — they arrived BECAUSE they were told everything
// still works. Status stays honest; the grace notice explains it.
const grace = computed(() => describeGrace((currentOrg.value?.organization as any)?.grace_ends_at));

const currentSubscription = computed(() => ({
  status: currentOrg.value?.organization?.subscription_status,
  trialEndsAt: currentOrg.value?.organization?.trial_ends_at,
  isFreeAccount: currentOrg.value?.organization?.is_free_account === true,
}));

const trialDaysRemaining = computed(() => {
  if (!currentSubscription.value.trialEndsAt) return null;
  const diff = new Date(currentSubscription.value.trialEndsAt).getTime() - Date.now();
  const days = Math.ceil(diff / 86_400_000);
  return days > 0 ? days : 0;
});

const formatDate = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : "N/A";

const formatPrice = (n: number | null | undefined) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0 }).format(Number(n) || 0);

const bandRange = (min: number | null, max: number | null) =>
  max == null ? `${min ?? 0}+ units` : `${min ?? 0}–${max} units`;

const STATUS: Record<string, { label: string; tone: string }> = {
  free: { label: "Free account", tone: "bg-primary/15 text-primary" },
  active: { label: "Active", tone: "bg-success/15 text-success" },
  trial: { label: "Trial", tone: "bg-info/15 text-info" },
  expired: { label: "Expired", tone: "bg-destructive/15 text-destructive" },
  canceled: { label: "Canceled", tone: "t-bg-subtle t-text" },
};
const statusChip = computed(
  () =>
    STATUS[currentSubscription.value.isFreeAccount ? "free" : String(currentSubscription.value.status)] ?? {
      label: "Unknown",
      tone: "t-bg-subtle t-text-muted",
    }
);

const canSubscribe = computed(
  () => !currentSubscription.value.isFreeAccount && currentSubscription.value.status !== "active"
);

// Back from Stripe, paid, and waiting for its word to reach the community
// (seconds by card, days by bank): no invitation to pay again meanwhile.
const route = useRoute();
const router = useRouter();
const paid = ref(route.query.redirect_status === "succeeded");
const settling = computed(() => paid.value && canSubscribe.value);
let recheck: ReturnType<typeof setTimeout> | undefined;
onMounted(() => {
  if (!paid.value) return;
  // Stripe's secret has no business staying in the address.
  if (route.query.payment_intent_client_secret) router.replace({ query: { redirect_status: "succeeded" } });
  let left = 10;
  const look = async () => {
    if (!settling.value || left-- <= 0) return;
    await refreshMemberships().catch(() => {});
    if (settling.value) recheck = setTimeout(look, 3000);
    else await refreshQuote();
  };
  recheck = setTimeout(look, 1500);
});
onBeforeUnmount(() => clearTimeout(recheck));

const handleSubscribe = async () => {
  if (!selectedOrgId.value) return;
  const cycle = interval.value;
  await saving.run("subscribe", async () => {
    try {
      const res = await $fetch<{ clientSecret: string | null; firstInvoiceCents: number; band: { name: string | null } }>(
        "/api/stripe/subscribe-band",
        { method: "POST", body: { organizationId: selectedOrgId.value, interval: cycle, onboarding: "standard" } }
      );
      if (!res?.clientSecret) {
        toast.error("Stripe didn't return a payment form — try again, or contact support.");
        return;
      }
      checkout.value = {
        clientSecret: res.clientSecret,
        email: user.value?.email || "",
        amountCents: res.firstInvoiceCents,
        planName: `${res.band.name || "Your band"} · ${cycle}`,
      };
    } catch (error: any) {
      // Already subscribed: the billing portal is where that is put right, and the
      // page has no other way there while the status isn't active.
      const live = ["active", "trialing", "past_due", "paused"].includes(error?.data?.data?.code);
      toast.error(
        failureReason(error, "Couldn't start the subscription"),
        live ? { action: { label: "Manage billing", onClick: handleManageBilling } } : undefined
      );
    }
  });
};

const onCheckoutError = (err: Error) => toast.error(failureReason(err, "Payment failed"));

// The Stripe-hosted billing portal (payment method, invoices, cancel).
const handleManageBilling = async () => {
  await saving.run("portal", async () => {
    try {
      const { url } = await $fetch<{ url: string }>("/api/stripe/portal", {
        method: "POST",
        body: { organizationId: selectedOrgId.value },
      });
      if (url && import.meta.client) window.location.href = url;
    } catch (error: any) {
      toast.error(failureReason(error, "Couldn't open the billing portal"));
    }
  });
};
</script>

<template>
  <PageContainer class="[&>*]:max-w-3xl">
    <AppPageHeader title="Subscription" description="One flat price per building, set by its number of units." />

    <!-- The settings shape (docs/plan-ux-rollout.md W12.1, 2.9 Settings): status,
         your band, the band ladder and help as headed grouped lists. The billing
         actions (Subscribe, Manage billing, Talk to us) are the same handlers. -->
    <div class="space-y-6" data-testid="subscription-surface">
      <!-- Status -->
      <section class="space-y-2" aria-labelledby="subscription-status-heading">
        <h2 id="subscription-status-heading" class="type-meta px-4">Status</h2>
        <AppGroupedList as="dl">
          <AppGroupedField label="Subscription">
            <span class="inline-flex flex-wrap items-center justify-end gap-2">
              <span
                class="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium"
                :class="statusChip.tone"
                data-testid="subscription-status"
              >
                {{ statusChip.label }}
              </span>
              <PaymentStripeModeBadge />
            </span>
          </AppGroupedField>
          <AppGroupedField v-if="currentSubscription.status === 'trial'" label="Trial ends">
            {{ formatDate(currentSubscription.trialEndsAt) }}
            <template v-if="trialDaysRemaining !== null">({{ trialDaysRemaining }} days left)</template>
          </AppGroupedField>
        </AppGroupedList>

        <div v-if="settling" class="flex items-start gap-3 px-4" role="status" data-testid="subscription-paid">
          <Icon name="i-lucide-circle-check" class="w-5 h-5 text-success flex-shrink-0 mt-0.5" />
          <p class="text-sm t-text-secondary">
            Thank you. Your payment went through to Stripe, and your subscription is being set up. A card takes a few
            seconds; a bank payment can take a few days. There's no need to pay again.
          </p>
        </div>
        <div v-else-if="currentSubscription.isFreeAccount" class="flex items-start gap-3 px-4">
          <Icon name="i-lucide-gift" class="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
          <p class="text-sm t-text-secondary">
            Your community has a free account with full access. No subscription payment is required.
          </p>
        </div>
        <div v-else-if="grace?.active" class="flex items-start gap-3 px-4">
          <Icon name="i-lucide-life-buoy" class="w-5 h-5 text-info flex-shrink-0 mt-0.5" />
          <div>
            <p class="font-medium t-text">{{ grace.headline }}</p>
            <p class="text-sm t-text-secondary mt-1">{{ grace.detail }}</p>
          </div>
        </div>
        <div
          v-else-if="currentSubscription.status === 'expired' || currentSubscription.status === 'canceled'"
          class="flex items-start gap-3 px-4"
        >
          <Icon name="i-lucide-alert-circle" class="w-5 h-5 text-destructive flex-shrink-0 mt-0.5" />
          <p class="text-sm t-text-secondary">
            Your subscription is {{ currentSubscription.status }}. Subscribe below to restore full access.
          </p>
        </div>

        <AppGroupedList v-if="currentSubscription.status === 'active'" as="ul">
          <li>
            <AppGroupedRow
              button
              icon="lucide:credit-card"
              title="Manage billing and payment methods"
              :meta="saving.is('portal') ? 'Opening Stripe…' : 'Invoices, payment method and cancelling, on Stripe'"
              data-testid="subscription-manage-billing"
              @click="handleManageBilling"
            />
          </li>
        </AppGroupedList>
      </section>

      <!-- Your band -->
      <section
        v-if="!currentSubscription.isFreeAccount"
        class="space-y-2"
        aria-labelledby="subscription-band-heading"
        data-testid="subscription-quote"
      >
        <h2 id="subscription-band-heading" class="type-meta px-4">Your band</h2>
        <div v-if="quotePending" class="flex justify-center py-8"><span class="spinner-ios spinner-ios--lg" /></div>

        <p v-else-if="quoteError || !quote" class="text-sm t-text-secondary px-4">
          We couldn't load your community's pricing. Refresh, or contact support below.
        </p>

        <template v-else>
          <AppGroupedList as="dl">
            <AppGroupedField label="Band">
              <span class="font-semibold" data-testid="subscription-band">{{ quote.band?.name || "No band" }}</span>
            </AppGroupedField>
            <AppGroupedField label="Units on file">
              {{ quote.units }}
              <template v-if="quote.band"> · {{ bandRange(quote.band.minUnits, quote.band.maxUnits) }}</template>
            </AppGroupedField>
            <AppGroupedField v-if="activeQuote?.available" label="Price">
              <span class="text-xl font-bold t-text tabular-nums" data-testid="subscription-price">
                {{ formatPrice(activeQuote.periodAmount) }}
              </span>
              <span class="t-text-muted">/{{ shownInterval === "annual" ? "year" : "month" }}</span>
              <span v-if="shownInterval === 'annual' && annualSaving" class="block text-sm text-success">
                saves {{ annualSaving }}% over monthly
              </span>
            </AppGroupedField>
          </AppGroupedList>

          <div v-if="!settling" :ref="saving.root" class="space-y-3 px-4">
            <AppSegmentedControl
              v-if="canSubscribe && !quote.band?.contactOnly"
              v-model="interval"
              :items="intervalItems"
              size="sm"
              label="Billing interval"
            />

            <template v-if="activeQuote?.available">
              <p v-if="canSubscribe && activeQuote.onboardingAmount" class="text-sm t-text-secondary">
                Plus a one-time {{ formatPrice(activeQuote.onboardingAmount) }} onboarding fee on the first invoice —
                {{ formatPrice((activeQuote.firstInvoiceCents ?? 0) / 100) }} today.
              </p>
              <AppButton v-if="canSubscribe" :saving="saving.is('subscribe')" saving-label="Opening…" data-testid="subscription-subscribe" @click="handleSubscribe">
                {{ currentSubscription.status === "trial" ? "Subscribe now" : "Subscribe" }}
              </AppButton>
            </template>

            <div v-else-if="activeQuote?.reason === 'contact_only'" class="space-y-3">
              <p class="text-sm t-text-secondary">
                Communities this size are priced with us directly — onboarding, migration and support are tailored.
              </p>
              <AppButton as="a" href="mailto:support@hoaconnect.info?subject=Subscription%20pricing" variant="outline">
                Talk to us
              </AppButton>
            </div>

            <p v-else class="text-sm t-text-secondary">
              {{ activeQuote?.message || "Self-serve checkout isn't available for this band yet." }}
              Contact support below and we'll set it up.
            </p>
          </div>
        </template>
      </section>

      <!-- The band ladder -->
      <section
        v-if="quote?.ladder?.length && !currentSubscription.isFreeAccount"
        class="space-y-2"
        aria-labelledby="subscription-ladder-heading"
      >
        <h2 id="subscription-ladder-heading" class="type-meta px-4">All bands</h2>
        <AppGroupedList as="ul" data-testid="subscription-ladder">
          <li v-for="b in quote.ladder" :key="b.slug || b.name || ''">
            <AppGroupedRow
              :title="b.current ? `${b.name} · yours` : (b.name || '')"
              :meta="bandRange(b.minUnits, b.maxUnits)"
              :trailing="b.contactOnly ? 'Contact us' : `${formatPrice(b.priceMonthly)}/mo`"
              :status="b.current ? 'ok' : undefined"
              :status-label="b.current ? 'Your band' : undefined"
            />
          </li>
        </AppGroupedList>
      </section>

      <!-- Help -->
      <section class="space-y-2" aria-labelledby="subscription-help-heading">
        <h2 id="subscription-help-heading" class="type-meta px-4">Need help?</h2>
        <AppGroupedList as="ul">
          <li>
            <AppGroupedRow
              to="mailto:support@hoaconnect.info"
              icon="lucide:life-buoy"
              title="Contact support"
              meta="Questions about billing, or a change to your subscription?"
            />
          </li>
        </AppGroupedList>
      </section>
    </div>

    <!-- Stripe checkout: the dialog is the card. -->
    <!-- allow-form-dialog: Stripe checkout (card in Stripe's iframe), not a record form; its fields are Stripe's, so the sheet's dirty check and ⌘↩ cannot see them. -->
    <Dialog v-model:open="checkoutOpen">
      <AppDialogContent class="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Complete your subscription</DialogTitle>
          <DialogDescription>{{ checkout?.planName }}</DialogDescription>
        </DialogHeader>
        <PaymentStripeCard
          v-if="checkout"
          :client-secret="checkout.clientSecret"
          :email="checkout.email"
          :amount="checkout.amountCents"
          payment-type="card"
          :return-url="returnUrl"
          @error="onCheckoutError"
        />
      </AppDialogContent>
    </Dialog>
  </PageContainer>
</template>
