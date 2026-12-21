<!--
  PaymentPayLinkPage — the states of the public pay-link page
  (docs/spec-pay-link.md §6.1, §6.2). No session and no app chrome: the link is
  the only authority, and every request goes to the link's own routes. Only
  what the answer carries is drawn: the community, unit labels and bill lines.

  `token` is the link in the address. `only` is the page `/p/<code>` redirects
  to (`invalid`, `expired`); `returned` is Stripe's `redirect_status` on the
  token-less return address.
-->
<script setup lang="ts">
import type { PayLinkBill } from "#core/shared/billing/pay-link";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { localDay } from "#core/shared/billing/bills";
import { dueCentsOf, nextUpcoming, payLinkBook, payLinkOrder, payLinkOwnerBalance, type PayLinkPaid } from "../../utils/pay-link-page";
import type { PayFoot } from "./Methods.vue";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  token?: string;
  only?: "invalid" | "expired";
  /** `/pay/expired?l=`: the handle a new link is asked for with. */
  handle?: string | null;
  /** `/pay/invalid?wait=1`: too many code tries. */
  wait?: boolean;
  returned?: string | null;
  /** `?account=1`: the receipt email's button (§5.1). */
  account?: boolean;
  /** `?preview=1`: the board reading an email's link. Read only. */
  preview?: boolean;
}>();

type View = "loading" | "bill" | "paid" | "returned" | "invalid" | "expired" | "links_off" | "module_off" | "quickbooks_leads" | "demo" | "not_collecting" | "rate_limited" | "failed";

const usd = (c: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(c / 100);

const view = ref<View>("loading");
const bill = ref<PayLinkBill | null>(null);
const canResend = ref(false);
/** A refusal after the link was read (§3.4 rows 5, 6, 7, 9): the community's name and its other ways to pay. */
const refused = ref<{ name: string; slug: string; otherWays: string | null } | null>(null);
const paid = ref<PayLinkPaid | null>(null);
const foot = ref<PayFoot | null>(null);
/** A new sheet (and intent) each time the bill is read. */
const sheetId = ref("");
const today = localDay();

const REFUSALS = new Set<View>(["invalid", "expired", "links_off", "module_off", "quickbooks_leads", "demo", "not_collecting", "rate_limited"]);

async function load() {
  view.value = "loading";
  paid.value = null;
  foot.value = null;
  try {
    bill.value = await $fetch<PayLinkBill>(`/api/pay/${encodeURIComponent(props.token!)}`, { query: props.preview ? { preview: 1 } : {} });
    sheetId.value = crypto.randomUUID();
    view.value = "bill";
  } catch (e: any) {
    const data = e?.data?.data;
    canResend.value = data?.canResend === true;
    const c = data?.community;
    refused.value = c && typeof c.name === "string" && c.name ? { name: c.name, slug: String(c.slug ?? ""), otherWays: typeof data.otherWays === "string" && data.otherWays ? data.otherWays : null } : null;
    const reason = e?.statusCode === 429 ? "rate_limited" : (data?.reason as View | undefined);
    view.value = reason && REFUSALS.has(reason) ? reason : "failed";
  }
}

onMounted(() => {
  if (props.only === "expired") {
    canResend.value = !!props.handle;
    view.value = "expired";
  } else if (props.only === "invalid") {
    view.value = props.wait ? "rate_limited" : "invalid";
  } else if (props.token === "return") {
    // Stripe's return address: it carries no link, so there is no bill to read.
    view.value = props.returned === "failed" ? "failed" : "returned";
  } else {
    void load();
  }
});

// --- The bill ---------------------------------------------------------------
const book = computed(() => (bill.value ? payLinkBook(bill.value) : null));
const balance = computed(() => (bill.value ? payLinkOwnerBalance(bill.value, today) : null));
const link = computed(() => ({
  token: props.token ?? "",
  cardPaused: bill.value?.cardPaused === true,
  cardPercentBps: bill.value?.cardPercentBps ?? 0,
  otherWays: bill.value?.otherWays ?? null,
  feeFree: {
    us_bank_account: bill.value?.feeFree?.us_bank_account === true,
    card: bill.value?.feeFree?.card === true,
  },
  connectAccountId: bill.value?.connectAccountId,
  livemode: bill.value?.livemode === true,
}));
const dueCents = computed(() => (bill.value ? dueCentsOf(bill.value) : 0));
const upcoming = computed(() => (bill.value ? nextUpcoming(bill.value) : null));
const somethingOnItsWay = computed(() => (bill.value?.balance.onItsWayCents ?? 0) > 0);
const payable = computed(() => dueCents.value > 0 || !!upcoming.value);
const heading = computed(() => {
  if (dueCents.value > 0) return `${usd(dueCents.value)} due`;
  if (upcoming.value) return "Nothing is due right now";
  return somethingOnItsWay.value ? "Nothing else to pay" : "Nothing to pay";
});
const buttonLabel = computed(() => {
  if (!foot.value) return "Pay";
  return dueCents.value > 0 ? foot.value.label : "Pay Early";
});

const name = computed(() => bill.value?.community.name || refused.value?.name || "the association");
/** The refusal's sentence starts with the community's name when it is known. */
const Name = computed(() => {
  const n = bill.value?.community.name || refused.value?.name;
  return n || "The association";
});
const communitySlug = computed(() => bill.value?.community.slug || refused.value?.slug || "");
const signInHref = computed(() => (communitySlug.value ? `/auth/login?redirect=/${communitySlug.value}/payments` : "/auth/login"));
const refusedOtherWays = computed(() => refused.value?.otherWays ?? null);
const expiresOn = computed(() => (bill.value ? formatCalendarDay(bill.value.expiresAt.slice(0, 10), { month: "short", day: "numeric", year: "numeric" }) : ""));

useHead(() => ({
  title: bill.value ? `Pay ${bill.value.community.name}` : "Pay your association",
  meta: [{ name: "robots", content: "noindex,nofollow" }],
}));

// --- After paying (§5.2) ----------------------------------------------------
function onPaid(result: PayLinkPaid) {
  paid.value = result;
  view.value = "paid";
}
const receiptWords = computed(() => {
  const typed = paid.value?.receiptTo;
  if (bill.value?.receiptOnFile) return `Receipt sent to the email the association has on file${typed ? ` and to ${typed}` : ""}.`;
  if (typed) return `Receipt sent to ${typed}.`;
  return "The association has no email for this home. Save this page or take a screenshot.";
});

// --- A new link (§2.6) ------------------------------------------------------
const resendWords = ref("");
/** Said over the button, which stays to be tried again. */
const resendFailed = ref("");
const resending = useSaving();
async function resend() {
  await resending.run(async () => {
    resendFailed.value = "";
    try {
      const res = await $fetch<{ message: string }>("/api/pay/resend", { method: "POST", body: { handle: props.handle || props.token } });
      resendWords.value = res.message;
    } catch (e: any) {
      resendFailed.value = failureReason(e, "That did not work. Try again in a few minutes.");
    }
  });
}

// --- A code from a letter ---------------------------------------------------
const code = ref("");
async function goToCode() {
  const c = code.value.trim();
  // A server route, not a page: it needs a full load.
  if (c) await navigateTo(`/p/${encodeURIComponent(c)}`, { external: true });
}
</script>

<template>
  <main class="t-bg-subtle t-text min-h-screen">
    <div class="mx-auto w-full max-w-[560px] space-y-4 px-4 py-6">
      <!-- Loading: the shape of a bill. -->
      <div v-if="view === 'loading'" class="space-y-4" data-testid="paylink-loading" aria-busy="true" aria-label="Loading your bill">
        <div class="h-8 w-40 animate-pulse rounded-md t-bg" />
        <div class="h-32 animate-pulse rounded-md t-bg" />
        <div class="h-24 animate-pulse rounded-md t-bg" />
      </div>

      <template v-else-if="bill && (view === 'bill' || view === 'paid')">
        <PaymentTestModeBand :test-mode="bill.testMode" />
        <header class="space-y-1">
          <div class="flex items-center gap-3">
            <img v-if="bill.community.logoUrl" :src="bill.community.logoUrl" alt="" class="h-10 w-10 shrink-0 rounded-md object-contain" />
            <p class="type-card min-w-0">{{ bill.community.name }}</p>
          </div>
          <div v-if="bill.community.accent" class="h-1 w-12 rounded-full" :style="{ background: bill.community.accent }" data-testid="paylink-accent" />
          <p v-if="bill.units.length" class="type-meta" data-testid="paylink-units">{{ bill.units.join(" · ") }}</p>
        </header>
      </template>

      <!-- A preview of a household's link: the lines, and no way to pay. -->
      <template v-if="view === 'bill' && bill && bill.preview">
        <p class="ios-card p-4 text-sm t-text" role="status" data-testid="paylink-preview">Preview: payments are turned off on this link</p>
        <!-- allow-page-h1: a public page with no shell (layout: false); the amount due is its title -->
        <h1 class="type-section">{{ heading }}</h1>
        <AppGroupedList v-if="bill.bills.length" as="dl">
          <template v-for="b in bill.bills" :key="b.key">
            <AppGroupedField v-for="l in b.lines" :key="l.chargeId" :label="[b.title, l.fundName, b.unitLabel].filter(Boolean).join(' · ')" :value="usd(l.cents)" />
          </template>
        </AppGroupedList>
      </template>

      <!-- The bill. -->
      <template v-else-if="view === 'bill' && bill && book && balance">
        <!-- The receipt's button lands here: opening it does nothing until tapped. -->
        <PaymentPayLinkAutopay v-if="account" :token="token!" :has-account="bill.hasAccount" />
        <!-- allow-page-h1: a public page with no shell (layout: false); the amount due is its title -->
        <h1 class="type-section" data-testid="paylink-heading">{{ heading }}</h1>
        <p v-if="!dueCents && upcoming" class="type-meta" data-testid="paylink-next">
          Next: {{ upcoming.title }}, {{ usd(upcoming.cents) }}<template v-if="upcoming.dueDate"> on {{ formatCalendarDay(upcoming.dueDate, { month: "short", day: "numeric" }) }}</template>.
        </p>
        <p v-else-if="!payable && !somethingOnItsWay" class="type-meta">This home owes nothing to {{ name }} today.</p>
        <PaymentBalanceLines v-if="payable || somethingOnItsWay" :balance="balance" compact />

        <!-- The bills and Pay hold still together while a payment goes through. -->
        <div v-if="payable || somethingOnItsWay || book.groups.length" class="space-y-4" data-saving-scope>
          <PaymentMethods
            :key="sheetId"
            mode="link"
            :link="link"
            :book="book"
            :order="payLinkOrder(book)"
            :today="today"
            :sheet-id="sheetId"
            return-url="/pay/return"
            @foot="(f: PayFoot | null) => (foot = f)"
            @paid="onPaid"
            @done="load"
          />
          <AppButton v-if="payable && foot" type="submit" form="payment-form" class="h-11 w-full" :saving="foot.paying" saving-label="Paying…" :disabled="foot.disabled" data-testid="paylink-pay">
            {{ buttonLabel }}
          </AppButton>
        </div>

        <!-- The household's own bill, so it shows where to send money; no notice can be sent without signing in. -->
        <div v-if="bill.ways && !bill.ways.empty" class="space-y-2" data-testid="paylink-ways">
          <PaymentWaysToPayCard :ways="bill.ways" :qr-url="(id: string) => bill?.waysQr?.[id] ?? null" hide-online />
          <p v-if="bill.ways.groups.length" class="type-meta">
            Sent it already? <NuxtLink :to="signInHref" class="underline underline-offset-2">Sign in to tell the board</NuxtLink>.
          </p>
        </div>

        <footer class="space-y-2 pt-2 text-center">
          <p class="type-meta">
            Secure payment to {{ name }} through Stripe. This page shows only what this home owes. Link works until {{ expiresOn }}.
          </p>
          <p v-if="bill.hasAccount" class="type-meta">
            Have an account?
            <NuxtLink :to="signInHref" class="inline-flex min-h-11 items-center underline underline-offset-2">Sign in to pay with your saved bank</NuxtLink>
          </p>
        </footer>
      </template>

      <!-- Paid (§5.2). -->
      <template v-else-if="view === 'paid' && paid && bill">
        <div class="space-y-4" data-testid="paylink-paid">
          <!-- allow-page-h1: a public page with no shell (layout: false); the outcome is its title -->
          <h1 class="type-section">{{ paid.status === "succeeded" ? "Paid. Thank you." : "On its way" }}</h1>
          <p class="type-meta" role="status">
            {{ paid.status === "succeeded" ? receiptWords : "Bank payments take up to 4 business days. We'll email the receipt when it clears." }}
          </p>
          <AppGroupedList as="dl">
            <AppGroupedField v-for="l in paid.lines" :key="l.id" :label="l.name" :value="usd(l.cents)" data-testid="paylink-paid-line" />
            <AppGroupedField v-if="paid.feeCents > 0" :label="paid.method === 'card' ? 'Card fee' : 'Bank fee'" :value="usd(paid.feeCents)" />
            <AppGroupedField label="Total" :value="usd(paid.totalCents)" strong />
          </AppGroupedList>
          <PaymentPayLinkAutopay :token="token!" :has-account="bill.hasAccount" />
        </div>
      </template>

      <!-- Everything else: one card, a heading, a sentence and at most one action. -->
      <div v-else-if="view !== 'loading'" class="ios-card space-y-3 p-5" :data-testid="`paylink-${view}`">
        <!-- allow-page-h1: a public page with no shell (layout: false); the state is its title -->
        <h1 class="type-section">
          {{
            {
              returned: "Thank you",
              invalid: "This link isn't valid",
              expired: "This link has expired",
              links_off: "Paying from a link is off",
              module_off: "Online payments are off",
              quickbooks_leads: "Pay from your invoice",
              demo: "Payments are turned off in the demo",
              not_collecting: "Online payments aren't set up",
              rate_limited: "Too many tries",
              failed: "Something went wrong",
            }[view as "invalid"]
          }}
        </h1>

        <p v-if="view === 'returned'" class="type-meta">Your payment is being recorded. A receipt follows by email when it clears.</p>
        <template v-else-if="view === 'invalid'">
          <p class="type-meta">Check that it was copied in full, or type the code from your letter.</p>
          <form class="space-y-3" @submit.prevent="goToCode">
            <label for="pay-code" class="text-sm t-text block">Code</label>
            <AppInput id="pay-code" v-model="code" autocomplete="off" autocapitalize="characters" placeholder="K7M2-QX9R-4T" class="h-11" data-testid="paylink-code" />
            <AppButton type="submit" class="h-11 w-full" :disabled="!code.trim()" data-testid="paylink-go">Go</AppButton>
          </form>
        </template>
        <template v-else-if="view === 'expired'">
          <p class="type-meta">Links work for 60 days.</p>
          <p v-if="resendWords" class="text-sm t-text" role="status" data-testid="paylink-resent">{{ resendWords }}</p>
          <p v-if="resendFailed" class="text-sm text-destructive" role="alert" data-testid="paylink-resend-failed">{{ resendFailed }}</p>
          <AppButton v-if="canResend && !resendWords" type="button" class="h-11 w-full" :saving="resending.is()" saving-label="Sending…" data-testid="paylink-resend" @click="resend">Email Me a New Link</AppButton>
        </template>
        <template v-else-if="view === 'links_off'">
          <p class="type-meta">{{ Name }} has turned off paying from a link. Sign in to pay, or contact the association.</p>
          <AppButton as="a" :href="signInHref" class="h-11 w-full" data-testid="paylink-signin">Sign In</AppButton>
        </template>
        <template v-else-if="view === 'module_off' || view === 'quickbooks_leads' || view === 'not_collecting'">
          <p v-if="view === 'module_off'" class="type-meta">{{ Name }} doesn't take payments online.</p>
          <p v-else-if="view === 'quickbooks_leads'" class="type-meta">Pay as your invoice from {{ name }} says.</p>
          <p v-else class="type-meta">{{ Name }} isn't set up to take payments online yet.</p>
          <div v-if="refusedOtherWays" class="space-y-1" data-testid="paylink-other-ways">
            <p class="text-sm t-text">Other ways to pay</p>
            <p class="whitespace-pre-line text-sm t-text-secondary">{{ refusedOtherWays }}</p>
          </div>
          <p v-else-if="view !== 'quickbooks_leads'" class="type-meta">Contact the association to pay another way.</p>
        </template>
        <p v-else-if="view === 'rate_limited'" class="type-meta">Wait a few minutes and try again.</p>
        <template v-else-if="view === 'failed'">
          <p class="type-meta">Nothing was charged.</p>
          <AppButton v-if="token && token !== 'return'" type="button" class="h-11 w-full" data-testid="paylink-retry" @click="load">Try Again</AppButton>
        </template>
      </div>
    </div>
  </main>
</template>
