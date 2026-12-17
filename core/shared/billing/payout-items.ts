/**
 * Stripe payouts in the books (docs/spec-payments-desk.md §7.2, D-32;
 * package 4.5a). Pure: from Stripe's payout and the balance transactions it
 * carried to the `stripe_payouts` row, the payments inside it and the other
 * items. Integer cents inside; dollars only on the row.
 *
 * Owner payments are direct charges (D-1): a payout happens on the
 * community's connected account, and its listing
 * (`balance_transactions?payout=po_…`, automatic payouts only, R2) holds:
 *   - `charge` (`ch_`, a card) and `payment` (`py_`, a bank debit; or, for a
 *     legacy destination charge, the platform's transfer landing) — payments;
 *   - refunds, returns, disputes, adjustments, application-fee refunds — items;
 *   - the payout's own `payout` line (−amount), which is not inside it.
 * A payment we cannot name (not booked here) is kept as an item, so the
 * listing stays whole (books rule 14).
 */

export type PayoutStatus = "pending" | "in_transit" | "paid" | "failed" | "canceled";

/** The parts of a Stripe payout this reads. */
export interface PayoutLike {
  id: string;
  amount: number;
  status: string;
  arrival_date?: number | null;
  automatic?: boolean | null;
  livemode?: boolean | null;
  failure_message?: string | null;
  failure_code?: string | null;
  destination?: string | { id?: string; last4?: string | null } | null;
  /** A routed payout's `{ org, route_key, run, payout_account }` (spec-fund-routing §4.7). */
  metadata?: Record<string, string> | null;
  /**
   * Stripe's `reconciliation_status`: `in_progress` until an automatic
   * payout's balance transactions can be listed, then `completed` (and
   * `payout.reconciliation_completed` fires). `not_applicable` for manual ones.
   */
  reconciliation_status?: string | null;
}

/** An automatic payout whose contents Stripe can list now: never while it is still reconciling. */
export const readyToItemise = (payout: Pick<PayoutLike, "reconciliation_status">): boolean => payout.reconciliation_status !== "in_progress";

/** The `stripe_payouts` fields a payout event sets (not the community, the bank or the items). */
export interface PayoutFields {
  stripe_payout_id: string;
  stripe_account: string | null;
  amount: number;
  status: PayoutStatus;
  arrival_date: string | null;
  automatic: boolean;
  destination_last4: string | null;
  failure_message: string | null;
  livemode: boolean;
}

const STATUSES: readonly PayoutStatus[] = ["pending", "in_transit", "paid", "failed", "canceled"];
/** Later states never step back: events arrive out of order (`payout.created` after `payout.paid`). A paid payout may still fail. */
const RANK: Record<PayoutStatus, number> = { pending: 0, in_transit: 1, paid: 2, failed: 3, canceled: 3 };

export const payoutStatusOf = (s: unknown): PayoutStatus => (STATUSES.includes(s as PayoutStatus) ? (s as PayoutStatus) : "pending");

/** The status to keep when `incoming` arrives on a row that says `stored`. */
export function nextPayoutStatus(stored: unknown, incoming: unknown): PayoutStatus {
  const a = stored == null ? null : payoutStatusOf(stored);
  const b = payoutStatusOf(incoming);
  if (!a) return b;
  return RANK[b] >= RANK[a] ? b : a;
}

/** Stripe's arrival date (a Unix time at midnight UTC) as a calendar day. */
export const arrivalDayOf = (unix: number | null | undefined): string | null =>
  typeof unix === "number" && Number.isFinite(unix) ? new Date(unix * 1000).toISOString().slice(0, 10) : null;

const centsToDollars = (c: number) => Math.round(c) / 100;

export function payoutFieldsOf(p: PayoutLike, account: string | null): PayoutFields {
  const dest = p.destination && typeof p.destination === "object" ? p.destination : null;
  const failure = p.failure_message || p.failure_code || null;
  return {
    stripe_payout_id: p.id,
    stripe_account: account,
    amount: centsToDollars(p.amount),
    status: payoutStatusOf(p.status),
    arrival_date: arrivalDayOf(p.arrival_date),
    automatic: p.automatic !== false,
    destination_last4: dest?.last4 ? String(dest.last4).slice(-4) : null,
    failure_message: failure ? String(failure) : null,
    livemode: p.livemode === true,
  };
}

/** The destination's id (`ba_…`/`card_…`), expanded or not. */
export const destinationIdOf = (p: PayoutLike): string | null =>
  typeof p.destination === "string" ? p.destination : (p.destination?.id ?? null);

// ── The listing ────────────────────────────────────────────────────────────

/** A balance transaction as listed with `expand: ['data.source']`. */
export interface BalanceTxnLike {
  id: string;
  type: string;
  amount: number;
  fee: number;
  net: number;
  /** `ch_…`/`py_…`/`re_…`/`dp_…`/`po_…`, or the expanded object. */
  source?:
    | string
    | { id?: string; payment_intent?: string | { id?: string } | null; source_transfer?: string | { id?: string } | null; charge?: string | { id?: string } | null }
    | null;
}

/** A payment's balance transaction, before it is named. */
export interface PayoutPaymentLine {
  bt: string;
  /** `ch_…` or `py_…` */
  source: string;
  /** The PaymentIntent, when the source names it (direct charges). */
  paymentIntent: string | null;
  /** A legacy destination charge's transfer (`tr_…`), to follow to the platform's charge. */
  transfer: string | null;
  amountCents: number;
  feeCents: number;
  netCents: number;
}

/** A non-payment item, as stored in `stripe_payouts.items`. */
export interface PayoutItem {
  type: string;
  /** Net, in dollars (what it added to or took from the payout). */
  amount: number;
  cents: number;
  /** The source: `re_…`, `dp_…`, `fee…`, or a payment not booked here. */
  ref: string | null;
  bt: string;
  /** A refund's or a return's charge (`ch_`/`py_`), when Stripe expanded it (rule 17 matches it). */
  charge?: string;
}

/**
 * A marker among the items, worth nothing: the payment `ref` (our transaction
 * id) in this payout was a legacy destination charge (rule 17).
 */
export const DESTINATION_PAYMENT = "destination_payment";

const PAYMENT_TYPES = new Set(["charge", "payment"]);
const REFUND_TYPES = new Set(["refund", "payment_refund", "payment_failure_refund"]);

const idOf = (v: unknown): string | null =>
  !v ? null : typeof v === "string" ? v : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : null;

/**
 * Splits a payout's listing: payment lines (to be named), every other line as
 * an item; the payout's own line is left out.
 */
export function splitPayoutListing(payoutId: string, bts: readonly BalanceTxnLike[]): { payments: PayoutPaymentLine[]; items: PayoutItem[] } {
  const payments: PayoutPaymentLine[] = [];
  const items: PayoutItem[] = [];
  const seen = new Set<string>();
  for (const b of bts) {
    if (seen.has(b.id)) continue;
    seen.add(b.id);
    const src = idOf(b.source);
    if (b.type === "payout" && (src === payoutId || !src)) continue;
    if (PAYMENT_TYPES.has(b.type) && src) {
      const obj = b.source && typeof b.source === "object" ? b.source : null;
      payments.push({
        bt: b.id,
        source: src,
        paymentIntent: idOf(obj?.payment_intent),
        transfer: idOf(obj?.source_transfer),
        amountCents: b.amount,
        feeCents: b.fee,
        netCents: b.net,
      });
      continue;
    }
    items.push(itemOf(b));
  }
  return { payments, items };
}

export const itemOf = (b: BalanceTxnLike): PayoutItem => {
  const charge = REFUND_TYPES.has(b.type) && b.source && typeof b.source === "object" ? idOf(b.source.charge) : null;
  return { type: b.type, amount: centsToDollars(b.net), cents: b.net, ref: idOf(b.source), bt: b.id, ...(charge ? { charge } : {}) };
};

/**
 * The row's makeup once the payments are named: `gross`/`fees` over the
 * payments booked here; `refunds` and `other` over the items (a payment not
 * booked here joins the items as `other`). gross − fees + refunds + other =
 * Σ every line's net, which Stripe's payout equals (rule 14).
 */
export function payoutMakeup(
  named: readonly PayoutPaymentLine[],
  unnamed: readonly PayoutPaymentLine[],
  items: readonly PayoutItem[],
): { gross: number; fees: number; refunds: number; other: number; items: PayoutItem[] } {
  const all: PayoutItem[] = [
    ...items,
    ...unnamed.map((p) => ({ type: "unbooked_payment", amount: centsToDollars(p.netCents), cents: p.netCents, ref: p.source, bt: p.bt })),
  ];
  const sum = (xs: readonly number[]) => xs.reduce((s, c) => s + c, 0);
  const refunds = sum(all.filter((i) => REFUND_TYPES.has(i.type)).map((i) => i.cents));
  const other = sum(all.filter((i) => !REFUND_TYPES.has(i.type)).map((i) => i.cents));
  return {
    gross: centsToDollars(sum(named.map((p) => p.amountCents))),
    fees: centsToDollars(sum(named.map((p) => p.feeCents))),
    refunds: centsToDollars(refunds),
    other: centsToDollars(other),
    items: all,
  };
}

// ── Rule 14 ────────────────────────────────────────────────────────────────

export interface StoredPayout {
  id: string;
  stripe_payout_id?: string | null;
  amount?: unknown;
  automatic?: boolean | null;
  items_read_at?: string | null;
  gross?: unknown;
  fees?: unknown;
  refunds?: unknown;
  other?: unknown;
  items?: unknown;
  bank_account?: unknown;
  destination_last4?: string | null;
}

const toCents = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : 0;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/** `items` as stored (JSON, or a JSON string from an older read). */
export function storedItemsOf(raw: unknown): PayoutItem[] {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  return Array.isArray(v) ? (v.filter((i) => i && typeof i === "object") as PayoutItem[]) : [];
}

const itemCents = (i: PayoutItem) => (typeof i.cents === "number" ? i.cents : toCents(i.amount));

/**
 * Books rule 14 for one community: each automatic payout whose items were
 * read is whole — (gross − fees) + Σ its items' net = its amount, the items
 * split into refunds and other as stored — and no balance transaction is in
 * two payouts.
 */
export function payoutListingProblems(payouts: readonly StoredPayout[]): { checked: number; problems: Array<{ payoutId: string; message: string }> } {
  const problems: Array<{ payoutId: string; message: string }> = [];
  const usd = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toFixed(2)}`;
  const firstOf = new Map<string, string>();
  let checked = 0;
  for (const p of payouts) {
    if (p.automatic === false || !p.items_read_at) continue;
    checked++;
    const name = `Payout ${p.stripe_payout_id || p.id.slice(0, 8)}`;
    const items = storedItemsOf(p.items);
    const itemsCents = items.reduce((s, i) => s + itemCents(i), 0);
    const payments = toCents(p.gross) - toCents(p.fees);
    const amount = toCents(p.amount);
    if (payments + itemsCents !== amount) {
      problems.push({ payoutId: p.id, message: `${name}: payments ${usd(payments)} + other items ${usd(itemsCents)} ≠ the payout's ${usd(amount)}` });
    }
    if (toCents(p.refunds) + toCents(p.other) !== itemsCents) {
      problems.push({ payoutId: p.id, message: `${name}: refunds ${usd(toCents(p.refunds))} + other ${usd(toCents(p.other))} ≠ its items ${usd(itemsCents)}` });
    }
    for (const i of items) {
      if (!i.bt) continue;
      const first = firstOf.get(i.bt);
      if (first && first !== p.id) problems.push({ payoutId: p.id, message: `${name}: ${i.bt} is also in another payout` });
      else firstOf.set(i.bt, p.id);
    }
  }
  return { checked, problems };
}
