/**
 * What Stripe holds for a community (docs/spec-payout-clarity.md §2, package
 * 1.3). Derived from rows already kept, no ledger table (Q1): counted online
 * payments in, what left Stripe's balance for them out, payouts made and paid.
 *
 *   waiting         = Σ in(p) − Σ out(p) − Σ made(po)      (= Stripe's balance)
 *   on its way      = payouts made that have not arrived
 *   with Stripe now = waiting + on its way
 *
 * `debits` and `stripeRead` are Stripe's side of refunded, returned or
 * disputed payments (`readStripeDebits`, or the routed job's stored ones). A
 * payment in neither falls back to the ledger's `amount − net_amount`; one
 * read is its `refund`/`return` rows (dues taken back, `duesTakenBackCents`)
 * plus its debit.
 *
 * Pure, integer cents. Every term counts only rows dated on or before `asOf`
 * (a day in the community's time zone).
 */
import { localIsoDate } from "../org-timezone";
import { estimateStripeCostCents } from "./quote";
import { wasTaken } from "./payout-clearing";
import type { PaymentDebit } from "../funds/route-read";

type Ref = string | { id?: unknown } | null | undefined;

export interface HeldTransaction {
  id: string;
  status?: string | null;
  method?: string | null;
  member?: Ref;
  amount?: unknown;
  net_amount?: unknown;
  stripe_fee?: unknown;
  platform_fee?: unknown;
  available_on?: string | null;
  balance_transaction?: string | null;
  stripe_payment_intent_id?: string | null;
  stripe_charge_id?: string | null;
  stripe_payment_method?: string | null;
  qbo_id?: string | null;
  disputed?: string | null;
  date_created?: string | null;
}

export interface HeldAllocation {
  id?: string;
  transaction?: Ref;
  kind?: string | null;
  amount?: unknown;
  date?: string | null;
  refund_ref?: string | null;
}

export interface HeldPayout {
  id: string;
  stripe_payout_id?: string | null;
  amount?: unknown;
  status?: string | null;
  arrival_date?: string | null;
  payout_account?: Ref;
  destination_last4?: string | null;
  date_created?: string | null;
}

export interface HeldPayoutAccount {
  id: string;
  bank_name?: string | null;
  last4?: string | null;
}

/** One movement in the Stripe account (§5.3's sheet rows, before the running balance). */
export interface HeldMovement {
  date: string;
  kind: "payment" | "refund" | "return" | "dispute" | "payout";
  paymentId?: string;
  payoutId?: string;
  memberId?: string | null;
  reference: string | null;
  grossCents?: number;
  feesCents?: number;
  /** In (+) or out (−) of the Stripe account. */
  netCents: number;
}

export interface StripeHeld {
  waitingCents: number;
  onItsWayCents: number;
  withStripeNowCents: number;
  notYetReleasedCents: number;
  readyBy: string | null;
  readyToSendCents: number;
  onItsWay: Array<{ payoutId: string; cents: number; accountLabel: string; arrivalDate: string | null }>;
  /** Counted payments with no `stripe_fee` yet: their in(p) uses the estimate. */
  unknownFees: string[];
  rows: HeldMovement[];
}

export interface StripeHeldRows {
  transactions: readonly HeldTransaction[];
  allocations: readonly HeldAllocation[];
  payouts: readonly HeldPayout[];
  payoutAccounts?: readonly HeldPayoutAccount[];
  /** Stripe's debits per payment (fresh or stored); absent = the ledger's figures. */
  debits?: readonly PaymentDebit[];
  /** Payments whose Stripe side was read, even when it found no debit. */
  stripeRead?: Iterable<string>;
}

const refId = (v: unknown): string | null =>
  v == null || v === "" ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v);
const centsOf = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : 0;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const set = (v: unknown) => v != null && v !== "";
const ymd = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
const addDays = (iso: string, n: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** A payout that left Stripe's balance (made), and one the bank has (arrived). */
export const PAYOUT_MADE = new Set(["pending", "in_transit", "paid"]);

/**
 * Stripe movements from before the community's books start counting Stripe
 * (`hoa_organizations.stripe_books_from`, stamped by a test-data reset, §3.5).
 * Stripe keeps test history a reset cannot clear, so rule 28 compares our
 * books with the balance less these.
 */
export interface StripeBefore {
  /** The stamp, as stored. */
  from: string;
  count: number;
  /** Their net sum, in (+) or out (−) of the balance. */
  cents: number;
}

/** Sum balance transactions created before `from` (Stripe's `created` is unix seconds). */
export function stripeBefore(
  balanceTransactions: ReadonlyArray<{ created: number; net: number; currency?: string | null }>,
  from: string,
): StripeBefore {
  const cutoff = Math.floor(Date.parse(from) / 1000);
  let count = 0;
  let cents = 0;
  for (const bt of balanceTransactions) {
    if (bt.currency && bt.currency !== "usd") continue;
    if (!(bt.created < cutoff)) continue;
    count++;
    cents += bt.net;
  }
  return { from, count, cents };
}

/** A payout Stripe made: a real `po_…` id, not a seed's `po_seed_…` (as §2.2 counts only real PaymentIntents). */
export const isRealPayout = (po: Pick<HeldPayout, "stripe_payout_id">): boolean => {
  const id = String(po.stripe_payout_id ?? "");
  return id.startsWith("po_") && !id.startsWith("po_seed_");
};

/** Stripe put money in the community's account for it (§2.2). */
export function countsAsHeld(t: HeldTransaction): boolean {
  if (t.method && t.method !== "online") return false;
  if (t.qbo_id) return false;
  if (!String(t.stripe_payment_intent_id ?? "").startsWith("pi_") || !t.stripe_charge_id) return false;
  return wasTaken(t);
}

/** What the ledger says left for a payment: `amount − net_amount`. */
export function ledgerRefundedCents(t: HeldTransaction): number {
  const gross = centsOf(t.amount);
  if (set(t.net_amount)) return Math.max(0, gross - centsOf(t.net_amount));
  return t.status === "refunded" || t.status === "failed" ? gross : 0;
}

/** Stripe's fee and the platform's, the fee estimated when Stripe's is not read yet. */
export function feesOf(t: HeldTransaction): { cents: number; estimated: boolean } {
  const platform = centsOf(t.platform_fee);
  if (set(t.stripe_fee)) return { cents: centsOf(t.stripe_fee) + platform, estimated: false };
  const method = t.stripe_payment_method === "us_bank_account" ? "us_bank_account" : "card";
  return { cents: estimateStripeCostCents(method, centsOf(t.amount)) + platform, estimated: true };
}

const outKind = (ref: string | null | undefined): HeldMovement["kind"] =>
  ref?.startsWith("fail:") ? "return" : ref?.startsWith("dispute:") ? "dispute" : "refund";
const outRef = (ref: string | null | undefined): string | null => (ref ? ref.replace(/^(refund|fail|dispute):/, "") : null);

export function stripeHeld(rows: StripeHeldRows, opts: { asOf: string; timeZone: string }): StripeHeld {
  const { asOf, timeZone } = opts;
  const dayOf = (iso: unknown): string | null => {
    if (!iso) return null;
    const t = Date.parse(String(iso));
    return Number.isFinite(t) ? localIsoDate(timeZone, new Date(t)) : ymd(iso);
  };
  const by = (d: string | null) => !d || d <= asOf;

  const allocsByPayment = new Map<string, HeldAllocation[]>();
  for (const a of rows.allocations) {
    const t = refId(a.transaction);
    if (t) allocsByPayment.set(t, [...(allocsByPayment.get(t) ?? []), a]);
  }
  const debitsByPayment = new Map<string, PaymentDebit[]>();
  for (const d of rows.debits ?? []) debitsByPayment.set(d.paymentId, [...(debitsByPayment.get(d.paymentId) ?? []), d]);
  const read = new Set([...(rows.stripeRead ?? []), ...debitsByPayment.keys()]);

  const movements: HeldMovement[] = [];
  const unknownFees: string[] = [];
  let inSum = 0;
  let outSum = 0;
  let notYetReleased = 0;
  let readyBy: string | null = null;

  for (const t of rows.transactions) {
    if (!countsAsHeld(t)) continue;
    const created = dayOf(t.date_created);
    if (!by(created)) continue;
    const id = String(t.id);
    const member = refId(t.member);
    const gross = centsOf(t.amount);
    const fees = feesOf(t);
    if (fees.estimated) unknownFees.push(id);
    const inCents = gross - fees.cents;
    inSum += inCents;
    movements.push({
      date: created ?? asOf, kind: "payment", paymentId: id, memberId: member,
      reference: t.balance_transaction || t.stripe_payment_intent_id || null,
      grossCents: gross, feesCents: fees.cents, netCents: inCents,
    });

    let out = 0;
    const back = (allocsByPayment.get(id) ?? []).filter((a) => (a.kind === "refund" || a.kind === "return") && by(ymd(a.date)));
    if (read.has(id)) {
      for (const a of back) {
        const c = -centsOf(a.amount);
        if (!c) continue;
        out += c;
        movements.push({ date: ymd(a.date) ?? created ?? asOf, kind: outKind(a.refund_ref), paymentId: id, memberId: member, reference: outRef(a.refund_ref), netCents: -c });
      }
      for (const d of debitsByPayment.get(id) ?? []) {
        if (!by(ymd(d.date)) || !d.cents) continue;
        out += d.cents;
        movements.push({ date: ymd(d.date) ?? created ?? asOf, kind: d.kind === "dispute_fee" ? "dispute" : "refund", paymentId: id, memberId: member, reference: null, netCents: -d.cents });
      }
    } else {
      // Stripe's side not read: the ledger's figure, dated by its last refund or return
      // allocation (any day, so a later refund is not pulled back into an earlier month).
      const backAll = (allocsByPayment.get(id) ?? []).filter((a) => a.kind === "refund" || a.kind === "return");
      const last = backAll.map((a) => ymd(a.date)).filter((d): d is string => !!d).sort().at(-1);
      out = by(last ?? null) ? ledgerRefundedCents(t) : 0;
      if (out) {
        const ref = backAll.find((a) => a.refund_ref)?.refund_ref;
        movements.push({ date: last ?? created ?? asOf, kind: t.status === "failed" ? "return" : outKind(ref), paymentId: id, memberId: member, reference: outRef(ref), netCents: -out });
      }
    }
    outSum += out;

    // Not released yet: all it holds is waiting.
    let releaseOn = ymd(t.available_on);
    if (!releaseOn && created && created > addDays(asOf, -7)) releaseOn = addDays(created, 7);
    if (releaseOn && releaseOn > asOf) {
      notYetReleased += Math.max(0, inCents - out);
      if (!readyBy || releaseOn > readyBy) readyBy = releaseOn;
    }
  }

  const labels = new Map((rows.payoutAccounts ?? []).map((a) => [String(a.id), [a.bank_name, a.last4 ? `••${a.last4}` : null].filter(Boolean).join(" ")]));
  let made = 0;
  let arrived = 0;
  const onItsWay: StripeHeld["onItsWay"] = [];
  for (const po of rows.payouts) {
    if (!PAYOUT_MADE.has(String(po.status ?? "")) || !isRealPayout(po)) continue;
    if (!by(dayOf(po.date_created))) continue;
    const cents = centsOf(po.amount);
    made += cents;
    const arrival = ymd(po.arrival_date);
    if (po.status === "paid" && by(arrival)) {
      arrived += cents;
      movements.push({ date: arrival ?? dayOf(po.date_created) ?? asOf, kind: "payout", payoutId: String(po.id), reference: po.stripe_payout_id ?? null, netCents: -cents });
    } else {
      const acct = refId(po.payout_account);
      const label = (acct && labels.get(acct)) || (po.destination_last4 ? `••${po.destination_last4}` : "") || "the bank";
      onItsWay.push({ payoutId: String(po.id), cents, accountLabel: label, arrivalDate: arrival });
    }
  }

  const waiting = inSum - outSum - made;
  const onItsWayCents = made - arrived;
  movements.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {
    waitingCents: waiting,
    onItsWayCents,
    withStripeNowCents: waiting + onItsWayCents,
    notYetReleasedCents: notYetReleased,
    readyBy,
    readyToSendCents: waiting - notYetReleased,
    onItsWay,
    unknownFees,
    rows: movements,
  };
}
