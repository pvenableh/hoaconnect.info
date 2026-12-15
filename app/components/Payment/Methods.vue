<script setup lang="ts">
/**
 * The pay sheet's body (docs/spec-payments-owner.md §2.4): the bills with a tick
 * each, "Pay a different amount", how to pay, the summary and Stripe's fields.
 * The server prices everything: the quote gives the lines, the fee and the
 * total, and one intent per sheet is updated as the owner changes their mind.
 * The pinned "Pay $X" is the sheet's (`foot`); it submits `#payment-form`.
 *
 * "Pay ahead" (§2.9.3): 3, 6 or 12 months of the owner's own dues, priced in
 * the same quote (one fee); the months post when the payment succeeds.
 *
 * "Pay with" (§3.5): saved methods (bank first), the wallet buttons, then a new
 * bank or card with Stripe's fields and "Use this next time". A saved method
 * has no fields: its intent is made and confirmed when Pay is pressed.
 *
 * `mode="link"` (docs/spec-pay-link.md §6.1): the same body on the public
 * pay-link page. The bills, the methods (bank and card only), Stripe's fields
 * and "Pay a different amount"; no saved methods, pay ahead, wallets or
 * saving (D-109), and every request goes to the link's own routes. Stripe's
 * fields are drawn for the quote's total alone (a deferred intent), and the
 * intent is made, or brought up to what the page shows, only when Pay is
 * pressed: opening the page makes no payment (the link allows few intent
 * calls, §4).
 * Paid is told to the page (`paid`), which draws its own done state.
 */
import { failureReason } from "#core/shared/failure-reason";
import { loadStripe } from "@stripe/stripe-js";
import { allBills, tickedChargeIds, tickedOwesCents, type Bill, type BillBook } from "#core/shared/billing/bills";
import { coversSentence } from "#core/shared/billing/covers";
import { STRIPE_MIN_CHARGE_CENTS } from "#core/shared/billing/fee-settings";
import type { CardFunding, Quote } from "#core/shared/billing/quote";
import { bankFirst, savedMethodName, type MyMethod } from "#core/shared/billing/saved-methods";
import type { ApplyOrder } from "#core/shared/funds/allocate";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { aheadSpan, isAheadId, PAY_AHEAD_MONTHS } from "#core/shared/billing/pay-ahead";
import { receiptUrl, waitForBooking } from "#core/app/composables/usePaymentBooked";
import type { PayLinkPaid } from "../../utils/pay-link-page";

const props = defineProps<{
  email?: string;
  organizationId?: string;
  /** The owner being paid for; null for the caller. */
  memberId?: string | null;
  returnUrl?: string;
  book: BillBook;
  order: ApplyOrder;
  /** Tick only this bill; otherwise every bill that is due. */
  focusBillKey?: string | null;
  /** Tick exactly these bills (paying off a payment plan). */
  focusBillKeys?: readonly string[] | null;
  today: string;
  /** Made when the sheet opened: a reopened sheet never reuses a paid intent. */
  sheetId: string;
  /** The caller's saved methods, the last used first (`my-methods`). */
  saved?: MyMethod[];
  /** "link": the public pay-link page. */
  mode?: "sheet" | "link";
  /** Link mode: the token and what the bill's answer says about paying. */
  link?: {
    token: string;
    cardPaused: boolean;
    cardPercentBps: number;
    otherWays: string | null;
    /** The bill's quotes say this way to pay has no fee: the state, the community or a 0% card fee, true for any amount. */
    feeFree?: Partial<Record<PayMethod, boolean>>;
    /** Where Stripe's fields load: the community's connected account and its mode. */
    connectAccountId?: string;
    livemode?: boolean;
  };
}>();

export interface PayFoot {
  label: string;
  disabled: boolean;
  /** A payment is going through: what is being paid must hold still. */
  paying: boolean;
}

const emit = defineEmits<{
  success: [paymentIntentId: string];
  /** The webhook has booked it (or ~30 s passed): read the bills once now. */
  booked: [transactionId: string | null];
  error: [error: Error];
  done: [];
  /** The sheet's pinned button; null once paid. */
  foot: [foot: PayFoot | null];
  /** A link away from the sheet was followed. */
  leave: [];
  /** Link mode: Stripe confirmed; the page shows the done state. */
  paid: [result: PayLinkPaid];
}>();

type PayMethod = "us_bank_account" | "card";
const isLink = props.mode === "link";
const METHODS: Array<{ method: PayMethod; label: string }> = [
  { method: "us_bank_account", label: isLink ? "Bank account" : "Add a bank account" },
  { method: "card", label: isLink ? "Card" : "Add a card" },
];
const linkPath = (tail: string) => `/api/pay/${encodeURIComponent(props.link!.token)}/${tail}`;
interface Intent {
  id: string;
  clientSecret: string;
  livemode: boolean;
  method: PayMethod;
  connectAccountId: string | null;
  save: boolean;
  /** Link mode: what the intent was last written for. */
  key?: string;
}

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);
const day = (d: string | null) => formatCalendarDay(d, { month: "short", day: "numeric" }, "");
// The link page has no community navigation (and reads no session).
const { buildOrgPath } = isLink ? { buildOrgPath: (p: string) => p } : useOrgNavigation();

// --- The bills ------------------------------------------------------------
const bills = computed(() => allBills(props.book));
const ticked = ref(new Set<string>(props.focusBillKeys?.length ? props.focusBillKeys : props.focusBillKey ? [props.focusBillKey] : props.book.defaultTicked));
const isTicked = (b: Bill) => b.pinned === true || ticked.value.has(b.key);
function toggle(b: Bill) {
  if (inFlight.value) return;
  const next = new Set(ticked.value);
  if (next.has(b.key)) next.delete(b.key);
  else next.add(b.key);
  ticked.value = next;
}

// What can be ticked, by unit: due bills, then the ones coming up.
const sections = computed(() =>
  props.book.groups
    .map((g) => {
      const open = g.bills.filter((b) => b.chargeIds.length && b.state !== "covered");
      return {
        key: g.bills[0]?.pinned ? "pinned" : (g.unitId ?? "-"),
        unit: props.book.byUnit && !g.bills[0]?.pinned ? (g.unitLabel ?? "Your account") : null,
        due: open.filter((b) => b.state !== "upcoming"),
        upcoming: open.filter((b) => b.state === "upcoming"),
      };
    })
    .filter((s) => s.due.length || s.upcoming.length),
);
const owesOf = (b: Bill) => b.lines.filter((l) => l.payable).reduce((s, l) => s + l.owesCents, 0);
const dueWords = (b: Bill) => {
  if (b.pinned) return "Always paid first";
  if (!b.dueDate) return "No due date";
  return b.dueDate === props.today ? "Due today" : `Due ${day(b.dueDate)}`;
};
// Why some bills are not in the list.
const notes = computed(() => {
  // The link page lists these as bills with their state (spec-pay-link §6.2).
  if (isLink) return [];
  const out: string[] = [];
  for (const b of bills.value) {
    if (b.state === "on_its_way") out.push(b.dueDate ? `Your ${day(b.dueDate)} bank payment is on its way.` : `Your bank payment for ${b.title} is on its way.`);
    else if (b.state === "covered") out.push(`${b.title} is covered by your credit.`);
    else if (b.state === "not_online") out.push(`${b.title} is paid as your QuickBooks invoice says.`);
  }
  return [...new Set(out)];
});

const settled = computed(() => (isLink ? bills.value.filter((b) => b.state === "on_its_way" || b.state === "covered") : []));

// --- The extra receipt address (link only) --------------------------------
const receiptEmail = ref("");
const receiptTo = computed(() => receiptEmail.value.trim().toLowerCase());
const receiptError = computed(() =>
  receiptTo.value && (receiptTo.value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(receiptTo.value)) ? "Check this email address." : null,
);

// --- A different amount ---------------------------------------------------
const amountOpen = ref(false);
const amountText = ref("");
const chargeIds = computed(() => tickedChargeIds(props.book, ticked.value));
const tickedCents = computed(() => tickedOwesCents(props.book, ticked.value));
/** Null = everything ticked; NaN = not a number yet. */
const amountCents = computed<number | null>(() => {
  const raw = amountText.value.replace(/[$,\s]/g, "");
  if (!raw) return null;
  return /^\d*(\.\d{0,2})?$/.test(raw) && raw !== "." ? Math.round(Number(raw) * 100) : Number.NaN;
});
const amountError = computed(() => {
  const a = amountCents.value;
  if (a == null) return null;
  if (Number.isNaN(a)) return "Enter an amount, like 50.00.";
  if (a > tickedCents.value) return "That is more than these bills come to.";
  if (a < STRIPE_MIN_CHARGE_CENTS) return `The least you can pay online is ${money(STRIPE_MIN_CHARGE_CENTS)}.`;
  return null;
});

// --- Pay ahead (§2.9.3) ------------------------------------------------------
interface AheadAnswer {
  offered: number[];
  months: number | null;
  cents: number;
  lines: Array<{ title: string; fundId: string | null; periodStart: string; periodEnd: string; cents: number }>;
}
/** Months chosen; null = off. Only for the owner's own dues. */
const aheadMonths = ref<number | null>(null);
/** The choices the server says would make a month (asked on the first quote). */
const aheadOffered = ref<number[]>([]);
const ahead = ref<AheadAnswer | null>(null);
let askedOffer = false;
const aheadWords = computed(() => (ahead.value?.months ? aheadSpan(ahead.value.lines) : ""));
function chooseAhead(m: number | null) {
  if (aheadMonths.value === m || inFlight.value) return;
  aheadMonths.value = m;
  if (m) {
    amountOpen.value = false;
    amountText.value = "";
  }
}

// --- The quote and the one intent -----------------------------------------
// What is chosen: a new method ("us_bank_account" | "card") or a saved one's id.
// The last used method is chosen when there is one (§3.5).
const choice = ref<string>(props.saved?.[0]?.id ?? "us_bank_account");
/** Saved methods the server no longer finds. */
const gone = ref(new Set<string>());
const savedMethods = computed(() => bankFirst((props.saved ?? []).slice(0, 5)).filter((m) => !gone.value.has(m.id)));
const chosenSaved = computed(() => savedMethods.value.find((m) => m.id === choice.value) ?? null);
const method = computed<PayMethod>(() => chosenSaved.value?.type ?? (choice.value === "card" ? "card" : "us_bank_account"));
const quotes = ref<Record<string, Quote>>({});
const fundings = ref<Record<string, CardFunding>>({});
/** The connected account and mode the wallet buttons load Stripe.js with. */
const connect = ref<{ accountId: string; livemode: boolean } | null>(null);
const quote = ref<Quote | null>(null);
const cardPercentBps = ref(0);
const paymentInstructions = ref<string | null>(null);
const otherOpen = ref(false);
const intent = ref<Intent | null>(null);
/** Link mode: the method Stripe's fields are drawn for (they need no intent). */
const fieldsFor = ref<PayMethod | null>(null);
const saveMethod = ref(true);
// allow-saving-state: the price is being worked out (a read), not a payment
const busy = ref(true);
const error = ref<string | null>(null);
/** The server's refusal of the typed amount, shown under the field. */
const refused = ref<string | null>(null);
const notice = ref<string | null>(null);
const element = ref({ ready: false, submitting: false });
const card = ref<{ refresh?: () => unknown } | null>(null);
const done = ref<{ status: string; quote: Quote; method: PayMethod; sentence: string; savedId: string | null; aheadWords?: string } | null>(null);
/** A bank entered by hand: Stripe's page to finish verifying it (§3.6). */
const verifyUrl = ref<string | null>(null);

const reasonOf = (err: any): string => failureReason(err, "Payment setup failed");

const baseBody = () => ({
  // A link's household and community come from the link alone; its routes refuse these.
  ...(isLink ? {} : { organizationId: props.organizationId }),
  chargeIds: chargeIds.value,
  sheetId: props.sheetId,
  ...(aheadMonths.value ? { aheadMonths: aheadMonths.value } : {}),
  ...(amountCents.value != null ? { amountCents: amountCents.value } : {}),
  ...(props.memberId ? { memberId: props.memberId } : {}),
});

const description = () =>
  `HOA dues: ${[...bills.value.filter(isTicked).map((b) => b.title), ...(aheadWords.value ? [`dues ahead for ${aheadWords.value}`] : [])].join(", ")}`.slice(0, 200);

const showChanged = (next: Quote) => {
  quote.value = next;
  notice.value = `The amount changed to ${money(next.totalCents)}.`;
};

/** Link mode: what an intent must carry to be current. */
const intentKey = (m: PayMethod) => JSON.stringify([m, chargeIds.value, amountCents.value, receiptTo.value]);

async function syncIntent(m: PayMethod, tries = 0): Promise<void> {
  const save = !isLink && saveMethod.value;
  const before = intent.value;
  try {
    const key = isLink ? intentKey(m) : undefined;
    const res = await $fetch<{ id: string; clientSecret: string; livemode?: boolean; connectAccountId?: string; quote?: Quote }>(isLink ? linkPath("intent") : "/api/stripe/paymentintent", {
      method: "POST",
      body: {
        ...baseBody(),
        method: m,
        quoteTotalCents: quote.value!.totalCents,
        ...(isLink
          ? receiptTo.value && !receiptError.value
            ? { receiptEmail: receiptTo.value }
            : {}
          : // "Use this next time", on by default (spec §3.2).
            { email: props.email, saveMethod: save, description: description() }),
        ...(intent.value ? { paymentIntentId: intent.value.id } : {}),
      },
    });
    intent.value = { id: res.id, clientSecret: res.clientSecret, livemode: res.livemode !== false, method: m, connectAccountId: res.connectAccountId ?? null, save, key };
    if (res.quote) quote.value = res.quote;
    // The same fields, now saving or not: they read the intent again.
    if (before && before.id === res.id && before.save !== save) await card.value?.refresh?.();
  } catch (err: any) {
    const data = err?.data?.data;
    if (tries < 2 && err?.statusCode === 409 && data?.reason === "quote_changed" && data.quote) {
      showChanged(data.quote as Quote);
      return syncIntent(m, tries + 1);
    }
    if (tries < 2 && err?.statusCode === 409 && data?.reason === "intent_not_updatable") {
      intent.value = null;
      return syncIntent(m, tries + 1);
    }
    throw err;
  }
}

// One run at a time, and only the latest choice is priced.
let latest = 0;
let chain: Promise<void> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;
function reprice(wait = 0) {
  const mine = ++latest;
  clearTimeout(timer);
  busy.value = true;
  quote.value = null;
  error.value = null;
  refused.value = null;
  notice.value = null;
  const offer = !isLink && !props.memberId && !askedOffer;
  if (((!chargeIds.value.length || tickedCents.value <= 0) && !aheadMonths.value && !offer) || amountError.value) {
    busy.value = false;
    return;
  }
  const go = () => {
    chain = chain.then(() => (mine === latest ? run(mine) : undefined));
  };
  if (wait) timer = setTimeout(go, wait);
  else go();
}

/** The link's quote prices one method; the other's row keeps only what holds for any amount. */
async function runLink(mine: number) {
  try {
    const m = method.value;
    const res = await $fetch<{ quote: Quote }>(linkPath("quote"), { method: "POST", body: { ...baseBody(), method: m } });
    if (mine !== latest) return;
    quotes.value = { [m]: res.quote };
    cardPercentBps.value = props.link!.cardPercentBps;
    paymentInstructions.value = props.link!.otherWays;
    quote.value = res.quote;
    // The fields are drawn now; the intent waits for Pay.
    fieldsFor.value = m;
  } catch (err: any) {
    if (mine !== latest) return;
    const reason = err?.data?.data?.reason;
    quote.value = null;
    if (["nothing_due", "below_minimum", "over_balance", "amount_too_small"].includes(reason) && amountCents.value != null) refused.value = reasonOf(err);
    else error.value = reasonOf(err);
    emit("error", err instanceof Error ? err : new Error(reasonOf(err)));
  } finally {
    if (mine === latest) busy.value = false;
  }
}

/** Link mode, on Pay: the intent is made, or brought up to what the page shows. Answers its secret. */
async function linkIntent(): Promise<string> {
  const m = method.value;
  const shown = quote.value!.totalCents;
  if (!intent.value || intent.value.method !== m || intent.value.key !== intentKey(m)) await syncIntent(m);
  if (quote.value!.totalCents !== shown) throw new Error(`The amount changed to ${money(quote.value!.totalCents)}. Check it and pay again.`);
  return intent.value!.clientSecret;
}

async function run(mine: number) {
  if (isLink) return runLink(mine);
  const key = choice.value;
  try {
    const res = await $fetch<{
      quotes: Array<{ method: PayMethod; savedMethodId?: string; cardFunding?: CardFunding; quote: Quote }>;
      cardPercentBps?: number;
      paymentInstructions?: string | null;
      connectAccountId?: string | null;
      livemode?: boolean;
      payAhead?: AheadAnswer;
    }>("/api/org/money/quote", {
      method: "POST",
      body: {
        ...baseBody(),
        // The first quote asks which pay-ahead choices there are (the owner's own dues only).
        ...(!props.memberId && !askedOffer ? { aheadOffer: true } : {}),
        options: [...METHODS.map((o) => ({ method: o.method })), ...savedMethods.value.map((m) => ({ savedMethodId: m.id }))],
      },
    });
    if (mine !== latest) return;
    if (res.payAhead) {
      askedOffer = true;
      aheadOffered.value = res.payAhead.offered.filter((n) => (PAY_AHEAD_MONTHS as readonly number[]).includes(n));
    }
    ahead.value = aheadMonths.value && res.payAhead?.months === aheadMonths.value ? res.payAhead : null;
    // Only the pay-ahead choices were asked for: nothing to price yet.
    if (!res.quotes.length) return;
    quotes.value = Object.fromEntries(res.quotes.map((q) => [q.savedMethodId ?? q.method, q.quote]));
    fundings.value = Object.fromEntries(res.quotes.filter((q) => q.savedMethodId).map((q) => [q.savedMethodId!, q.cardFunding ?? "unknown"]));
    cardPercentBps.value = res.cardPercentBps ?? 0;
    paymentInstructions.value = res.paymentInstructions ?? null;
    connect.value = res.connectAccountId ? { accountId: res.connectAccountId, livemode: res.livemode === true } : null;
    // A saved method that is gone is not offered; a new bank account takes its place.
    const missing = savedMethods.value.filter((m) => !quotes.value[m.id]).map((m) => m.id);
    if (missing.length) gone.value = new Set([...gone.value, ...missing]);
    if (missing.includes(key)) {
      choice.value = "us_bank_account";
      return;
    }
    quote.value = quotes.value[key] ?? null;
    if (quote.value && !chosenSaved.value) await syncIntent(method.value);
  } catch (err: any) {
    if (mine !== latest) return;
    const reason = err?.data?.data?.reason;
    quote.value = null;

    if (["nothing_due", "below_minimum", "over_balance"].includes(reason) && amountCents.value != null) refused.value = reasonOf(err);
    else error.value = reasonOf(err);
    emit("error", err instanceof Error ? err : new Error(reasonOf(err)));
  } finally {
    if (mine === latest) busy.value = false;
  }
}

watch(() => chargeIds.value.join(","), () => reprice());
watch(aheadMonths, () => reprice());
watch(choice, () => reprice());
watch(saveMethod, () => reprice());
watch(amountText, () => reprice(400));
onMounted(() => reprice());

// Opened on a charge, or a plan to pay off: the sheet lists every bill, so the
// first one asked for may be far down it.
const focusKeys = new Set(props.focusBillKeys?.length ? props.focusBillKeys : props.focusBillKey ? [props.focusBillKey] : []);
const startKey = sections.value.flatMap((s) => [...s.due, ...s.upcoming]).find((b) => focusKeys.has(b.key))?.key;
let startRow: HTMLElement | null = null;
const keepStartRow = (key: string, el: unknown) => {
  if (startKey && key === startKey) startRow = el as HTMLElement | null;
};
onMounted(() => startRow?.scrollIntoView({ block: "center" }));
onBeforeUnmount(() => clearTimeout(timer));

// D-A: a debit or prepaid card carries no card fee. Before the card is
// confirmed, the server reads its funding and re-prices the sheet's intent;
// the sheet shows the new amount. Returns the total the intent now holds.
async function repriceForCard(paymentMethodId: string): Promise<number> {
  const res = await $fetch<{ quote: Quote; intentAmountCents?: number }>(isLink ? linkPath("quote") : "/api/org/money/quote", {
    method: "POST",
    body: { ...baseBody(), method: "card", paymentMethodId, ...(intent.value ? { paymentIntentId: intent.value.id } : {}) },
  });
  const was = quote.value?.totalCents ?? 0;
  quote.value = res.quote;
  if (res.quote.totalCents !== was) notice.value = `No card fee on this card. The total is ${money(res.quote.totalCents)}.`;
  return res.intentAmountCents ?? res.quote.totalCents;
}

// --- Paying with a saved method (§3.3) -------------------------------------
const saving = useSaving();
/**
 * A payment is going through (a saved method here, or Stripe's fields). Changing
 * a bill, an amount or the method now would price again and empty the quote the
 * result is drawn from: money taken, and an error or the Pay form on screen.
 */
const inFlight = computed(() => saving.active.value || element.value.submitting);
function choose(key: string) {
  if (!inFlight.value) choice.value = key;
}
// Part of the idempotency key: kept while an attempt's outcome is unknown, new
// after a refusal (or the refusal would be answered again from Stripe's cache).
let attempt = props.sheetId;
const returnUrlFull = () => (props.returnUrl ? new URL(props.returnUrl, window.location.origin).toString() : undefined);

async function paySaved() {
  const m = chosenSaved.value;
  const q = quote.value;
  if (!m || !q || busy.value) return;
  await saving.run(async () => {
    error.value = null;
    try {
      const res = await $fetch<{ id: string; status: string; clientSecret: string; livemode?: boolean; connectAccountId: string }>("/api/stripe/paymentintent", {
        method: "POST",
        body: {
          ...baseBody(),
          sheetId: attempt,
          method: m.type,
          savedMethodId: m.id,
          email: props.email,
          quoteTotalCents: q.totalCents,
          description: description(),
          ...(returnUrlFull() ? { returnUrl: returnUrlFull() } : {}),
        },
      });
      let status = res.status;
      if (status === "requires_action") {
        // 3D Secure: the bank asks the owner to confirm.
        const stripe = await loadStripe(stripePublicKeyFor(res.livemode === false), { stripeAccount: res.connectAccountId });
        if (!stripe) throw new Error("Failed to load Stripe");
        const next = await stripe.handleNextAction({ clientSecret: res.clientSecret });
        if (next.error) throw next.error;
        status = next.paymentIntent?.status ?? status;
      }
      if (status !== "succeeded" && status !== "processing") throw Object.assign(new Error("The payment did not go through. Nothing was charged."), { type: "not_completed" });
      handleSuccess(res.id, status, q, m.type);
    } catch (err: any) {
      const data = err?.data?.data;
      if (err?.statusCode === 409 && data?.reason === "quote_changed" && data.quote) {
        quotes.value = { ...quotes.value, [m.id]: data.quote as Quote };
        showChanged(data.quote as Quote);
      } else {
        error.value = reasonOf(err);
        if (err?.statusCode || err?.type) attempt = crypto.randomUUID();
        emit("error", err instanceof Error ? err : new Error(reasonOf(err)));
      }
    }
  });
}

// --- A wallet (§3.4) --------------------------------------------------------
let walletQuote: Quote | null = null;
const walletError = (message: string | null) => (error.value = message);

/** The wallet's intent: a card payment, re-priced by the card's funding (D-A). */
async function prepareWallet(paymentMethodId: string) {
  const shown = quotes.value.card!;
  const made = await $fetch<{ id: string; clientSecret: string }>("/api/stripe/paymentintent", {
    method: "POST",
    body: { ...baseBody(), sheetId: crypto.randomUUID(), method: "card", email: props.email, quoteTotalCents: shown.totalCents, saveMethod: false, description: description() },
  });
  const priced = await $fetch<{ quote: Quote; intentAmountCents?: number }>("/api/org/money/quote", {
    method: "POST",
    body: { ...baseBody(), method: "card", paymentMethodId, paymentIntentId: made.id },
  });
  const total = priced.intentAmountCents ?? priced.quote.totalCents;
  if (total > shown.totalCents) throw new Error(`The amount changed to ${money(total)}. Check it and pay again.`);
  walletQuote = priced.quote;
  return { clientSecret: made.clientSecret };
}

// --- Words ----------------------------------------------------------------
/** The fee of one way to pay: a new method's kind, or a saved method's id. */
const methodMeta = (key: string, m: PayMethod): string => {
  const q = quotes.value[key];
  if (isLink && m === "card" && props.link!.cardPaused) return "Card payments from this link are paused for a day.";
  const feeFree = isLink ? (props.link!.feeFree ?? {}) : {};
  if (!q) {
    if (!isLink) return "";
    if (feeFree[m]) return "No fee";
    if (m === "card") return props.link!.cardPercentBps ? `${props.link!.cardPercentBps / 100}% fee` : "";
    return feeFree.card ? "" : "Lowest fee";
  }
  if (q.feeCents <= 0) {
    const funding = fundings.value[key];
    return (funding === "debit" || funding === "prepaid") && q.feeReason !== "community_pays" ? "No fee on this card" : "No fee";
  }
  if (m === "us_bank_account") {
    const cardFee = quotes.value.card?.feeCents ?? (feeFree.card ? 0 : undefined);
    return `${money(q.feeCents)} fee${cardFee == null || q.feeCents <= cardFee ? " · Lowest fee" : ""}`;
  }
  const exact = q.feeCents === Math.round((q.subtotalCents * cardPercentBps.value) / 10000);
  return exact ? `${cardPercentBps.value / 100}% fee (${money(q.feeCents)})` : `${money(q.feeCents)} fee`;
};
const savedMeta = (m: MyMethod) => [m.type === "card" ? "Card" : "Bank", methodMeta(m.id, m.type)].filter(Boolean).join(" · ");
const feeName = (m: PayMethod) => (m === "us_bank_account" ? "Bank fee" : "Card fee");
const feeLabel = computed(() => feeName(method.value));

const covers = (q: Quote, paid: boolean) => {
  const reached = new Set(q.lines.map((l) => l.chargeId));
  // The months paid ahead are said once: "the dues for January–March 2027 in full".
  const aheadCents = q.lines.filter((l) => isAheadId(l.chargeId)).reduce((s, l) => s + l.cents, 0);
  const lines = [
    ...q.lines.filter((l) => !isAheadId(l.chargeId)),
    ...(aheadCents > 0 ? [{ chargeId: "ahead", fundId: "", title: `Dues for ${aheadWords.value}`, cents: aheadCents, kind: "charge" as const, owesCents: aheadCents }] : []),
  ];
  return coversSentence(lines, {
    bills: bills.value,
    order: props.order,
    untouched: bills.value.filter((b) => isTicked(b) && !b.lines.some((l) => reached.has(l.chargeId))).map((b) => b.key),
    paid,
  });
};
const amountSentence = computed(() => (amountCents.value != null && quote.value && !amountError.value ? covers(quote.value, false) : null));

/** The done state's rows: each line named by its bill, and its unit when there are several. */
const doneLines = computed(() => {
  const lines = done.value?.quote.lines ?? [];
  const aheadCents = lines.filter((l) => isAheadId(l.chargeId)).reduce((s, l) => s + l.cents, 0);
  return [
    ...lines
      .filter((l) => !isAheadId(l.chargeId))
      .map((l) => {
        const bill = bills.value.find((b) => b.lines.some((x) => x.chargeId === l.chargeId));
        const label = bill?.lines.find((x) => x.chargeId === l.chargeId)?.label ?? l.title;
        const name = !bill || bill.title === label ? label : `${bill.title} · ${label}`;
        return { id: l.chargeId, name: props.book.byUnit && bill?.unitLabel ? `${bill.unitLabel} · ${name}` : name, cents: l.cents };
      }),
    // The months paid ahead as one line (§2.9.3).
    ...(aheadCents > 0 ? [{ id: "ahead", name: `Dues paid ahead · ${done.value?.aheadWords ?? ""}`, cents: aheadCents }] : []),
  ];
});

// Stripe confirms before the webhook books: wait for the booking (2.6), then the
// done step links the receipt and the page reads its bills once.
const receiptId = ref<string | null>(null);
const waiting = { cancelled: false };
onBeforeUnmount(() => { waiting.cancelled = true; });
function handleSuccess(paymentIntentId: string, status: string, q: Quote = quote.value!, paidWith: PayMethod = method.value) {
  done.value = { status, quote: q, method: paidWith, sentence: covers(q, true).sentence, savedId: chosenSaved.value?.id ?? null, aheadWords: aheadWords.value };
  emit("success", paymentIntentId);
  if (isLink) {
    // No session: the page draws its own done state and the webhook emails the receipt.
    emit("paid", {
      status: status === "succeeded" ? "succeeded" : "processing",
      method: paidWith,
      totalCents: q.totalCents,
      feeCents: q.feeCents,
      lines: doneLines.value,
      receiptTo: receiptTo.value && !receiptError.value ? receiptTo.value : null,
    });
    return;
  }
  void waitForBooking(props.organizationId!, paymentIntentId, { signal: waiting }).then((id) => {
    if (waiting.cancelled) return;
    receiptId.value = id;
    emit("booked", id);
  });
}

const foot = computed<PayFoot | null>(() => {
  if (done.value || verifyUrl.value != null) return null;
  const q = quote.value;
  const submitting = inFlight.value;
  const notReady = chosenSaved.value
    ? false
    : isLink
      ? fieldsFor.value !== method.value || !element.value.ready
      : !intent.value || intent.value.method !== method.value || !element.value.ready;
  return {
    label: submitting ? "Processing Payment..." : q ? `Pay ${money(q.totalCents)}` : "Pay",
    disabled: busy.value || !q || notReady || submitting || (isLink && (!!receiptError.value || !!amountError.value)),
    paying: submitting,
  };
});
watch(foot, (f) => emit("foot", f), { immediate: true });
</script>

<template>
  <div :ref="saving.root" class="w-full space-y-4">
    <!-- Paid: shown in the sheet, not on another page. -->
    <div v-if="done" class="space-y-4 py-4" data-testid="pay-done">
      <div class="text-center">
        <Icon name="heroicons:check-circle" class="h-12 w-12 mx-auto mb-3 text-success" />
        <h2 class="type-section mb-1">{{ done.status === "succeeded" ? "Payment received" : "Payment on its way" }}</h2>
        <p class="text-sm t-text-secondary">
          {{ done.status === "succeeded" ? `${money(done.quote.totalCents)} was paid.` : `${money(done.quote.totalCents)} is being processed by your bank. It can take a few days; your balance updates when it clears.` }}
        </p>
        <p class="text-sm t-text mt-2" data-testid="pay-done-sentence">{{ done.sentence }}</p>
      </div>
      <AppGroupedList as="dl">
        <AppGroupedField v-for="l in doneLines" :key="l.id" :label="l.name" :value="money(l.cents)" data-testid="pay-done-line" />
        <AppGroupedField v-if="done.quote.feeCents > 0" :label="feeName(done.method)" :value="money(done.quote.feeCents)" />
      </AppGroupedList>
      <!-- Offered once, to the owner paying their own bills (spec §4.5). -->
      <!-- The receipt once the payment is booked (spec §2.4, §5.3). -->
      <AppButton v-if="receiptId" type="button" variant="outline" as="a" :href="receiptUrl(organizationId!, receiptId)" target="_blank" rel="noopener" class="w-full" data-testid="pay-done-receipt">View Receipt</AppButton>
      <PaymentAutopayOffer v-if="!memberId" :org-id="organizationId!" :paid-with="done.savedId" :method="done.method" />
      <AppButton type="button" class="w-full" @click="emit('done')">Done</AppButton>
    </div>

    <!-- A bank typed in by hand: two small deposits first (§3.6). -->
    <div v-else-if="verifyUrl != null" class="space-y-4 py-4 text-center" data-testid="pay-verify">
      <Icon name="lucide:landmark" class="h-12 w-12 mx-auto t-text-muted" />
      <h2 class="type-section">Check your bank</h2>
      <p class="text-sm t-text-secondary" role="status">
        Check your bank in 1–2 business days for a small deposit from Stripe. We'll email you a link to finish.
      </p>
      <p class="text-sm t-text-secondary">Your bills stay unpaid until the account is verified.</p>
      <AppButton v-if="verifyUrl" type="button" as="a" :href="verifyUrl" target="_blank" rel="noopener" class="w-full" data-testid="pay-verify-link">Open Verification Page</AppButton>
      <AppButton type="button" variant="outline" class="w-full" @click="emit('done')">Done</AppButton>
    </div>

    <template v-else>
      <!-- The bills, a tick each. -->
      <div v-for="s in sections" :key="s.key" class="space-y-2" data-testid="pay-bill-group">
        <p v-if="s.unit" class="type-micro t-text-muted px-1">{{ s.unit }}</p>
        <template v-for="(list, i) in [s.due, s.upcoming]" :key="i">
          <p v-if="i === 1 && list.length" class="type-micro t-text-muted px-1">Coming up</p>
          <AppGroupedList v-if="list.length">
            <div v-for="b in list" :key="b.key" :ref="(el) => keepStartRow(b.key, el)" class="flex items-start" :data-bill="b.key">
              <!-- allow-raw-button: a whole bill row as one 44px checkbox -->
              <button
                type="button"
                :role="b.pinned ? undefined : 'checkbox'"
                :aria-checked="b.pinned ? undefined : isTicked(b)"
                :disabled="b.pinned"
                class="flex min-h-11 min-w-0 flex-1 items-start gap-3 py-3 pl-4 text-left"
                :class="{ 'pr-4': isLink }"
                data-testid="pay-bill"
                @click="toggle(b)"
              >
                <Icon
                  v-if="!b.pinned"
                  :name="isTicked(b) ? 'lucide:square-check-big' : 'lucide:square'"
                  class="mt-0.5 h-5 w-5 shrink-0"
                  :class="isTicked(b) ? 't-text-accent' : 't-text-muted'"
                />
                <span class="min-w-0 flex-1">
                  <span class="flex justify-between gap-3">
                    <span class="type-card">{{ b.title }}</span>
                    <span class="type-card tabular-nums">{{ money(owesOf(b)) }}</span>
                  </span>
                  <span class="type-meta block">{{ dueWords(b) }}</span>
                  <template v-if="b.lines.length > 1">
                    <span v-for="l in b.lines" :key="l.chargeId" class="flex justify-between gap-3 pl-3 text-sm t-text-secondary">
                      <span class="min-w-0">{{ l.label }}</span>
                      <span class="tabular-nums">{{ money(l.owesCents) }}</span>
                    </span>
                  </template>
                </span>
              </button>
              <NuxtLink
                v-if="!isLink"
                :to="buildOrgPath(`/payments/${b.lines[0]!.chargeId}`)"
                class="flex size-11 shrink-0 items-center justify-center t-text-muted"
                :aria-label="`Details of ${b.title}`"
                data-testid="pay-bill-details"
                @click="emit('leave')"
              >
                <Icon name="lucide:ellipsis" class="h-4 w-4" />
              </NuxtLink>
            </div>
          </AppGroupedList>
        </template>
      </div>
      <p v-for="n in notes" :key="n" class="text-sm t-text-muted px-1" data-testid="pay-note">{{ n }}</p>

      <!-- Link mode: what can't be ticked, said on the bill itself (spec-pay-link §6.2). -->
      <AppGroupedList v-if="settled.length">
        <div v-for="b in settled" :key="b.key" class="flex min-h-11 items-center justify-between gap-3 px-4 py-3" data-testid="pay-settled">
          <span class="min-w-0">
            <span class="type-card block">{{ b.unitLabel && book.byUnit ? `${b.unitLabel} · ${b.title}` : b.title }}</span>
            <span class="type-meta block">{{ dueWords(b) }}</span>
          </span>
          <AppStatusDot v-if="b.state === 'on_its_way'" tone="info" label="On its way" />
          <span v-else class="type-meta shrink-0">Covered by your credit</span>
        </div>
      </AppGroupedList>

      <!-- Pay ahead (§2.9.3): the next months of the owner's own dues, one fee. -->
      <div v-if="!memberId && aheadOffered.length" class="space-y-2" data-testid="pay-ahead">
        <p id="pay-ahead" class="type-micro t-text-muted px-1">Pay ahead</p>
        <AppGroupedList>
          <div role="radiogroup" aria-labelledby="pay-ahead" class="flex gap-1 p-1">
            <!-- allow-raw-button: one 44px segment of the pay-ahead choice -->
            <button
              v-for="m in [null, ...aheadOffered]"
              :key="m ?? 0"
              type="button"
              role="radio"
              :aria-checked="aheadMonths === m"
              :disabled="amountCents != null"
              class="min-h-11 flex-1 rounded-md px-2 text-sm"
              :class="aheadMonths === m ? 't-bg-subtle t-text font-medium' : 't-text-secondary'"
              :data-testid="`pay-ahead-${m ?? 'off'}`"
              @click="chooseAhead(m)"
            >
              {{ m ? `${m} months` : "Off" }}
            </button>
          </div>
          <div v-if="ahead && ahead.months" class="flex justify-between gap-3 px-4 py-3" data-testid="pay-ahead-line">
            <span class="min-w-0">
              <span class="type-card block">Dues paid ahead</span>
              <span class="type-meta block">{{ aheadWords }}</span>
            </span>
            <span class="type-card tabular-nums">{{ money(ahead.cents) }}</span>
          </div>
        </AppGroupedList>
        <p v-if="aheadMonths" class="px-1 text-sm t-text-muted">These months post when your payment clears, already paid.</p>
      </div>

      <AppGroupedList v-if="!aheadMonths">
        <AppGroupedRow v-if="!amountOpen" button title="Pay a different amount" data-testid="pay-amount-open" @click="amountOpen = true" />
        <div v-else class="space-y-2 px-4 py-3">
          <label for="pay-amount" class="type-card block">Pay a different amount</label>
          <div class="flex items-center gap-2">
            <span class="t-text-secondary" aria-hidden="true">$</span>
            <AppInput id="pay-amount" v-model="amountText" inputmode="decimal" autocomplete="off" class="h-11 flex-1" data-testid="pay-amount" />
          </div>
          <p v-if="amountError || refused" class="text-sm text-destructive" role="alert" data-testid="pay-amount-error">{{ amountError || refused }}</p>
          <template v-else-if="amountSentence">
            <p class="text-sm t-text" role="status" data-testid="pay-covers">{{ amountSentence.sentence }}</p>
            <p v-if="amountSentence.orderNote" class="text-sm t-text-secondary">{{ amountSentence.orderNote }}</p>
          </template>
        </div>
      </AppGroupedList>

      <div class="space-y-2">
        <p id="pay-with" class="type-micro t-text-muted px-1">Pay with</p>
        <AppGroupedList role="radiogroup" aria-labelledby="pay-with">
          <!-- allow-raw-button: a whole method row as one 44px radio -->
          <button
            v-for="m in savedMethods"
            :key="m.id"
            type="button"
            role="radio"
            :aria-checked="choice === m.id"
            class="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left"
            data-testid="pay-method-saved"
            @click="choose(m.id)"
          >
            <Icon :name="choice === m.id ? 'lucide:circle-dot' : 'lucide:circle'" class="h-5 w-5 shrink-0" :class="choice === m.id ? 't-text-accent' : 't-text-muted'" />
            <span class="min-w-0 flex-1">
              <span class="type-card block">{{ savedMethodName(m) }}</span>
              <span class="type-meta block">{{ savedMeta(m) }}</span>
            </span>
          </button>
          <PaymentWalletButtons
            v-if="connect && quotes.card"
            v-show="(chargeIds.length || aheadMonths) && !amountError"
            :quote="quotes.card"
            :stripe-account="connect.accountId"
            :livemode="connect.livemode"
            :return-url="returnUrl"
            :busy="busy"
            :prepare="prepareWallet"
            @success="(id: string, status: string) => handleSuccess(id, status, walletQuote!, 'card')"
            @error="walletError"
          />
          <!-- allow-raw-button: a whole method row as one 44px radio -->
          <button
            v-for="o in METHODS"
            :key="o.method"
            type="button"
            role="radio"
            :aria-checked="choice === o.method"
            class="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left"
            :data-testid="`pay-method-${o.method}`"
            :disabled="isLink && o.method === 'card' && link!.cardPaused"
            @click="choose(o.method)"
          >
            <Icon :name="choice === o.method ? 'lucide:circle-dot' : 'lucide:circle'" class="h-5 w-5 shrink-0" :class="choice === o.method ? 't-text-accent' : 't-text-muted'" />
            <span class="min-w-0 flex-1">
              <span class="type-card block">{{ o.label }}</span>
              <span v-if="methodMeta(o.method, o.method)" class="type-meta block">{{ methodMeta(o.method, o.method) }}</span>
            </span>
          </button>
        </AppGroupedList>
      </div>

      <div v-if="error" class="rounded-md t-bg-subtle p-4" role="alert" data-testid="pay-error">
        <p class="text-sm t-text-secondary">{{ error }}</p>
      </div>

      <div v-if="!chargeIds.length && !aheadMonths" class="px-1 text-sm t-text-muted" data-testid="pay-nothing-ticked">{{ bills.length ? "Tick a bill to pay it." : "Choose how many months to pay ahead." }}</div>
      <!-- A saved method: no fields. The sheet's Pay confirms it. -->
      <form v-else-if="chosenSaved" id="payment-form" @submit.prevent="paySaved" />
      <template v-else>
        <!-- Stripe's fields: one intent for the sheet, updated as the choices change. -->
        <div v-if="busy && (isLink ? fieldsFor !== method : intent?.method !== method)" class="flex justify-center py-8"><div class="spinner-ios" /></div>
        <template v-if="isLink ? fieldsFor === method : intent && intent.method === method">
          <PaymentStripeCard
            ref="card"
            :key="isLink ? `link-${method}` : `${intent!.id}-${method}`"
            :payment-type="method"
            :amount="quote?.totalCents || tickedCents || ahead?.cents || 1"
            :email="isLink ? '' : email"
            :client-secret="isLink ? null : intent!.clientSecret"
            :livemode="isLink ? link!.livemode !== false : intent!.livemode"
            :stripe-account="isLink ? (link!.connectAccountId ?? null) : intent!.connectAccountId"
            in-place
            external-submit
            :return-url="returnUrl"
            :reprice="method === 'card' ? repriceForCard : undefined"
            :deferred-intent="isLink ? linkIntent : undefined"
            @state="(s: { ready: boolean; submitting: boolean }) => (element = s)"
            @success="(id: string, status: string) => handleSuccess(id, status)"
            @verify="(url: string) => (verifyUrl = url)"
            @error="(e: Error) => emit('error', e)"
          />
          <div v-if="isLink" class="space-y-1 px-1">
            <label for="pay-receipt-email" class="text-sm t-text block">Email receipt to (optional)</label>
            <AppInput id="pay-receipt-email" v-model="receiptEmail" type="email" inputmode="email" autocomplete="email" placeholder="you@example.com" class="h-11" data-testid="pay-receipt-email" />
            <p v-if="receiptError" class="text-sm text-destructive" role="alert" data-testid="pay-receipt-error">{{ receiptError }}</p>
          </div>
          <div v-else class="flex min-h-11 items-center justify-between gap-3 px-1" data-testid="pay-save">
            <span id="pay-save-label" class="text-sm t-text">Use this next time</span>
            <AppSwitch v-model="saveMethod" aria-labelledby="pay-save-label" />
          </div>
        </template>
      </template>

      <AppGroupedList v-if="quote" as="dl" data-testid="pay-quote">
        <AppGroupedField v-if="amountCents == null" :label="aheadMonths ? (chargeIds.length ? 'Bills and dues ahead' : 'Dues ahead') : 'Bills'" :value="money(quote.subtotalCents + quote.creditUsedCents)" />
        <AppGroupedField v-else label="Payment" :value="money(quote.subtotalCents)" />
        <AppGroupedField v-if="amountCents == null && quote.creditUsedCents > 0" label="Covered by your credit" :value="`−${money(quote.creditUsedCents)}`" data-testid="pay-credit-line" />
        <AppGroupedField v-if="quote.feeCents > 0" :label="feeLabel" :value="money(quote.feeCents)" data-testid="pay-fee-line" />
        <AppGroupedField v-else-if="quote.absorbedFeeCents > 0 && quote.feeReason === 'community_pays'" :label="feeLabel" value="Covered by your community" data-testid="pay-fee-line" />
        <AppGroupedField label="Total" :value="money(quote.totalCents)" strong data-testid="pay-total" />
      </AppGroupedList>
      <p v-if="notice" class="text-sm t-text px-1" role="status" data-testid="pay-notice">{{ notice }}</p>

      <!-- The way to pay with no fee: the community's own instructions (a check). -->
      <AppGroupedList v-if="quote && quote.feeCents > 0 && paymentInstructions">
        <AppGroupedRow button title="Other ways to pay" :aria-expanded="otherOpen" data-testid="pay-other-ways" @click="otherOpen = !otherOpen" />
        <p v-if="otherOpen" class="whitespace-pre-line px-4 py-3 text-sm t-text-secondary" data-testid="pay-no-fee-way">To pay with no fee: {{ paymentInstructions }}</p>
      </AppGroupedList>
    </template>
  </div>
</template>
