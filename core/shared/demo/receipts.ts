// Demo receipts: every charge the demo seed marks paid gets the payment a real
// one would have, so a resident's charge page shows a receipt with a method and
// a reference instead of "Not recorded".
//
// Pure: seed.ts reads the seeded paid charges and the demo's payments, and this
// says which payments to write and which to clear. Idempotent the way the rest
// of the seed is: a charge already covered by a payment gets nothing new, and a
// payment is only ever the seed's to delete when it carries DEMO_SEED_NOTE.
//
// A payment links its charge the way real ones do: `payment_request`, plus
// `payment_request_id` in its metadata as the PaymentIntent route sets it. Most
// read as recorded by the community (an admin's "Mark paid", `manual_<charge
// id>`, as core/server/api/org/payments/record.post.ts writes); each member's
// two most recent read as a card ending 4242.
//
// Each payment then gets its `payment_allocations` rows, split by allocate.ts
// as a real payment's are (docs/spec-funds.md §2), so fund balances and the
// charge page read the demo's payments the same way: planDemoAllocations.
import { DEMO_SEED_NOTE } from "./round3";
import { allocatePayment } from "../funds/allocate";
import { cents, fromCents } from "../money/charge-corrections";

/** The notes that mark a charge as the seed's: the ledger's, and the six-login scenario's. */
export const SEEDED_CHARGE_NOTES = [DEMO_SEED_NOTE, "Demo scenario"] as const;

/** How many of each member's latest paid charges read as paid by card. */
export const DEMO_CARD_PAYMENTS = 2;

export interface DemoPaidCharge {
  id: string;
  organization: string;
  member: string | { id: string };
  title?: string | null;
  amount?: number | string | null;
  amount_paid?: number | string | null;
  paid_at?: string | null;
  status?: string | null;
  notes?: string | null;
  /** Null reads as the operating fund. */
  fund?: string | { id: string } | null;
  due_date?: string | null;
  request_type?: string | null;
  /** The home it is billed on; the payment takes it. */
  unit?: string | { id: string } | null;
}

export interface DemoPaymentRow {
  id?: string;
  payment_request?: string | { id: string } | null;
  status?: string | null;
  notes?: string | null;
  date_created?: string | null;
  /** Read only where the receivables fields exist. */
  method?: string | null;
  stripe_payment_intent_id?: string | null;
}

/**
 * How the seed's offline payments were made (docs/spec-receivables.md §2): a
 * stable pick from the charge id, so a re-run gives the same method and the
 * same check number. Mostly checks, some transfers and cash.
 */
export const DEMO_OFFLINE_METHODS = ["check", "check", "check", "ach", "cash", "money_order"] as const;

export interface DemoOfflineFacts {
  method: (typeof DEMO_OFFLINE_METHODS)[number];
  /** A check or money order number, or a confirmation for a transfer; none for cash. */
  reference: string | null;
  /** The day it was received: the day the charge was paid. */
  received_on: string;
}

const hash = (id: string) => [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);

/** The method, reference and day received a seeded offline payment carries once the receivables fields exist. */
export function demoOfflineFacts(chargeId: string, paidAt: string | null | undefined): DemoOfflineFacts {
  const h = hash(chargeId);
  const method = DEMO_OFFLINE_METHODS[h % DEMO_OFFLINE_METHODS.length]!;
  const number = 1000 + (h % 9000);
  const reference = method === "cash" ? null : method === "ach" ? `ACH-${number}${(h >>> 3) % 10}` : String(number);
  return { method, reference, received_on: new Date(paidAt ?? 0).toISOString().slice(0, 10) };
}

export interface DemoPaymentWrite {
  organization: string;
  member: string;
  payment_request: string;
  unit?: string;
  status: "succeeded";
  amount: number;
  net_amount: number;
  currency: "usd";
  description: string;
  stripe_payment_intent_id: string;
  stripe_charge_id: string | null;
  stripe_payment_method: "card" | null;
  last4: string | null;
  notes: string;
  metadata: { demo: "true"; payment_request_id: string };
  /** Offline payments only, and only where the receivables fields exist (`planDemoPayments` with `receivables`). */
  method?: DemoOfflineFacts["method"];
  reference?: string | null;
  received_on?: string;
  /** Back-dated after the create (Directus stamps its own), so the payment sits on the day the charge was paid. */
  date_created: string;
}

const idOf = (v: string | { id: string } | null | undefined): string | null => (v && typeof v === "object" ? v.id : (v as string | null | undefined)) ?? null;
const time = (d?: string | null) => {
  const t = Date.parse(d ?? "");
  return Number.isFinite(t) ? t : 0;
};
const compact = (id: string) => id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 24);

/** The payment one paid charge would have. */
export function demoPaymentFor(charge: DemoPaidCharge, byCard: boolean, receivables = false): DemoPaymentWrite {
  const amount = Number(charge.amount_paid ?? charge.amount ?? 0) || Number(charge.amount ?? 0);
  const paidAt = charge.paid_at ? new Date(charge.paid_at).toISOString() : new Date(0).toISOString();
  return {
    organization: charge.organization,
    member: String(idOf(charge.member)),
    payment_request: charge.id,
    ...(charge.unit ? { unit: String(idOf(charge.unit)) } : {}),
    status: "succeeded",
    amount,
    net_amount: amount,
    currency: "usd",
    description: charge.title ?? "Payment",
    stripe_payment_intent_id: byCard ? `demo_pi_${compact(charge.id)}` : `manual_${charge.id}`,
    stripe_charge_id: byCard ? `demo_ch_${compact(charge.id)}` : null,
    stripe_payment_method: byCard ? "card" : null,
    last4: byCard ? "4242" : null,
    notes: DEMO_SEED_NOTE,
    metadata: { demo: "true", payment_request_id: charge.id },
    ...(receivables && !byCard ? demoOfflineFacts(charge.id, charge.paid_at) : {}),
    date_created: paidAt,
  };
}

/**
 * What to write and clear. `charges` are the seed's charges in one demo
 * community (any status); `payments` are that community's payments that are
 * either the seed's or linked to one of those charges.
 *
 *  - create: a payment for each seeded paid charge no succeeded or refunded
 *    payment covers yet; each member's DEMO_CARD_PAYMENTS latest by card.
 *  - remove: the seed's own payments whose charge is gone (the ledger rewrites
 *    its charges, and the link is SET NULL) or is no longer paid.
 *  - redate: a payment already on a seeded paid charge but dated another day
 *    (one an older seed wrote on the day it ran), moved to the day the charge
 *    was paid, so the charge page's payment row agrees with its receipt.
 */
export function planDemoPayments(
  charges: DemoPaidCharge[],
  payments: DemoPaymentRow[],
  opts: { receivables?: boolean } = {}
): {
  create: DemoPaymentWrite[];
  remove: string[];
  redate: { id: string; date_created: string }[];
  /** With `receivables`: the seed's older offline payments that lack a method, given one. */
  annotate?: Array<{ id: string } & DemoOfflineFacts>;
} {
  const seeded = charges.filter((c) => (SEEDED_CHARGE_NOTES as readonly string[]).includes(String(c.notes ?? "")));
  const paid = seeded.filter((c) => c.status === "paid");
  const paidIds = new Set(paid.map((c) => String(c.id)));

  const remove = payments
    .filter((p) => p.notes === DEMO_SEED_NOTE && p.id)
    .filter((p) => {
      const linked = idOf(p.payment_request);
      return !linked || !paidIds.has(String(linked));
    })
    .map((p) => String(p.id));
  const removed = new Set(remove);

  const covered = new Set(
    payments
      .filter((p) => !removed.has(String(p.id)) && ["succeeded", "refunded"].includes(String(p.status)))
      .map((p) => idOf(p.payment_request))
      .filter(Boolean)
      .map(String)
  );

  // Each member's latest paid charges, newest first, are the ones paid by card.
  const byMember = new Map<string, DemoPaidCharge[]>();
  for (const c of paid) {
    const m = String(idOf(c.member));
    byMember.set(m, [...(byMember.get(m) ?? []), c]);
  }
  const byCard = new Set<string>();
  for (const list of byMember.values())
    [...list]
      .sort((a, b) => time(b.paid_at) - time(a.paid_at) || String(a.id).localeCompare(String(b.id)))
      .slice(0, DEMO_CARD_PAYMENTS)
      .forEach((c) => byCard.add(String(c.id)));

  const create = paid
    .filter((c) => !covered.has(String(c.id)))
    .sort((a, b) => time(a.paid_at) - time(b.paid_at) || String(a.id).localeCompare(String(b.id)))
    .map((c) => demoPaymentFor(c, byCard.has(String(c.id)), opts.receivables));

  const paidOn = new Map(paid.filter((c) => c.paid_at).map((c) => [String(c.id), new Date(c.paid_at!).toISOString()]));
  const redate = payments
    .filter((p) => p.id && !removed.has(String(p.id)))
    .flatMap((p) => {
      const day = paidOn.get(String(idOf(p.payment_request)));
      if (!day || (p.date_created ?? "").slice(0, 10) === day.slice(0, 10)) return [];
      return [{ id: String(p.id), date_created: day }];
    });

  if (!opts.receivables) return { create, remove, redate };

  const paidAtOf = new Map(paid.map((c) => [String(c.id), c.paid_at ?? null]));
  const annotate = payments
    .filter((p) => p.id && !removed.has(String(p.id)) && p.notes === DEMO_SEED_NOTE && !p.method && String(p.stripe_payment_intent_id ?? "").startsWith("manual_"))
    .flatMap((p) => {
      const chargeId = String(idOf(p.payment_request) ?? "");
      return paidAtOf.has(chargeId) ? [{ id: String(p.id), ...demoOfflineFacts(chargeId, paidAtOf.get(chargeId)) }] : [];
    });
  return { create, remove, redate, annotate };
}

/** An offline demo payment as the deposit plan reads it. */
export interface DemoDepositPayment {
  id: string;
  status?: string | null;
  amount?: number | string | null;
  notes?: string | null;
  method?: string | null;
  received_on?: string | null;
  deposit?: string | { id: string } | null;
}

export interface DemoDepositWrite {
  key: "closed" | "open";
  row: {
    organization: string;
    status: "closed" | "open";
    reference: string | null;
    notes: string;
    deposit_date: string | null;
    bank_total: number | null;
  };
}

/** The checks one closed deposit takes; the newest few wait in the open one. */
export const DEMO_CLOSED_DEPOSIT_SIZE = 4;
export const DEMO_OPEN_DEPOSIT_SIZE = 2;

/**
 * Two deposits for the demo community (docs/spec-receivables.md §2): the older
 * offline payments in one closed deposit whose bank total matches what they
 * add up to, the next newest in one open deposit. Only the seed's own
 * succeeded offline payments that sit in no deposit; once the seed has a
 * deposit of its own (`existing`) nothing is planned, so a rerun writes
 * nothing. `assign` lists the payment ids for each deposit, by `key`.
 */
export function planDemoDeposits(input: {
  organization: string;
  payments: DemoDepositPayment[];
  /** The seed's deposits already written (notes = DEMO_SEED_NOTE). */
  existing: Array<{ id: string }>;
}): { create: DemoDepositWrite[]; assign: Record<"closed" | "open", string[]> } {
  const none = { create: [], assign: { closed: [], open: [] } };
  if (input.existing.length) return none;
  const loose = input.payments
    .filter((p) => p.notes === DEMO_SEED_NOTE && p.status === "succeeded" && p.method && p.method !== "online" && !idOf(p.deposit ?? null))
    .sort((a, b) => String(a.received_on ?? "").localeCompare(String(b.received_on ?? "")) || a.id.localeCompare(b.id));
  if (loose.length < 2) return none;

  const openIds = loose.slice(-DEMO_OPEN_DEPOSIT_SIZE).map((p) => p.id);
  const closed = loose.slice(0, Math.max(0, loose.length - DEMO_OPEN_DEPOSIT_SIZE)).slice(-DEMO_CLOSED_DEPOSIT_SIZE);
  const closedCents = closed.reduce((t, p) => t + cents(p.amount), 0);
  const create: DemoDepositWrite[] = [];
  if (closed.length) {
    create.push({
      key: "closed",
      row: {
        organization: input.organization,
        status: "closed",
        reference: "Slip 1001",
        notes: DEMO_SEED_NOTE,
        deposit_date: String(closed[closed.length - 1]!.received_on ?? "").slice(0, 10) || null,
        bank_total: fromCents(closedCents),
      },
    });
  }
  create.push({ key: "open", row: { organization: input.organization, status: "open", reference: null, notes: DEMO_SEED_NOTE, deposit_date: null, bank_total: null } });
  return { create, assign: { closed: closed.map((p) => p.id), open: openIds } };
}

/** A demo payment as written (it has an id now). */
export interface DemoBookedPayment {
  id: string;
  organization: string;
  member: string | { id: string } | null;
  payment_request?: string | { id: string } | null;
  status?: string | null;
  amount?: number | string | null;
  notes?: string | null;
  date_created?: string | null;
}

export interface DemoAllocationWrite {
  organization: string;
  transaction: string;
  payment_request: string | null;
  fund: string;
  member: string | null;
  kind: "payment" | "credit" | "credit_applied" | "refund";
  amount: number;
  date: string;
}

/**
 * The allocation rows the seed's payments still lack. Only the seed's own
 * succeeded payments, and only those with no allocation row yet, so a rerun
 * writes nothing. Each pays its one charge (in the charge's fund, else
 * Operating); anything over the charge is credit, as allocatePayment says.
 */
export function planDemoAllocations(input: {
  payments: DemoBookedPayment[];
  charges: DemoPaidCharge[];
  /** The transactions that already have allocation rows. */
  allocated: Array<string | { id: string }>;
  operatingFundId: string;
}): DemoAllocationWrite[] {
  const done = new Set(input.allocated.map((t) => String(idOf(t))));
  const charges = new Map(input.charges.map((c) => [String(c.id), c]));
  return input.payments
    .filter((p) => p.notes === DEMO_SEED_NOTE && p.status === "succeeded" && !done.has(String(p.id)))
    .flatMap((p) => {
      const charge = charges.get(String(idOf(p.payment_request ?? null)));
      const { lines } = allocatePayment({
        amountCents: cents(p.amount),
        charges: charge
          ? [{ id: String(charge.id), fundId: idOf(charge.fund ?? null), remainingCents: cents(charge.amount), dueDate: charge.due_date ?? null, requestType: charge.request_type ?? null }]
          : [],
        operatingFundId: input.operatingFundId,
      });
      const date = (p.date_created ?? charge?.paid_at ?? new Date(0).toISOString()).slice(0, 10);
      return lines.map((l) => ({
        organization: p.organization,
        transaction: String(p.id),
        payment_request: l.chargeId,
        fund: l.fundId,
        member: idOf(p.member) ? String(idOf(p.member)) : null,
        kind: l.kind,
        amount: fromCents(l.amountCents),
        date,
      }));
    });
}
