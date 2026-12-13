/**
 * Splitting money across charges and funds (docs/spec-funds.md §5). Pure, in
 * integer cents. The webhook and `record.post.ts` call these and write the
 * lines as `payment_allocations` rows; they no longer compute splits
 * themselves.
 *
 * - A payment goes oldest due first; within a due date, dues and assessments
 *   before late fees (`due_date_then_type`, Q2). A charge takes at most what
 *   it still owes; the rest is the member's credit (Q3), held in Operating.
 * - A refund comes back credit first, then newest due first, each line giving
 *   back at most what it holds (Q11).
 */
import { cents, fromCents } from "../money/charge-corrections";
import { requestStatusAfter } from "../billing/refund";

/**
 * `interest_first` is Florida's order (§ 718.116(3), § 720.3085(3); docs/
 * spec-payments-desk.md §19.4): interest, then late fees, then collection
 * costs, then the assessments, whatever the payment says.
 */
export type ApplyOrder = "due_date_then_type" | "due_date_only" | "fees_last" | "interest_first";
export const DEFAULT_APPLY_ORDER: ApplyOrder = "due_date_then_type";

/** Every order a community can pick. The one list: nothing else declares it (D-66). */
export const APPLY_ORDERS: readonly ApplyOrder[] = ["due_date_then_type", "due_date_only", "fees_last", "interest_first"];

/** `hoa_organizations.allocation_order` as an order; the default when unset or unknown. */
export function asApplyOrder(v: unknown): ApplyOrder {
  return APPLY_ORDERS.includes(v as ApplyOrder) ? (v as ApplyOrder) : DEFAULT_APPLY_ORDER;
}

/** What a charge is, as far as the apply order and the owner's screen care. */
export type ChargeKind = "interest" | "late_fee" | "collection_cost" | "charge";

/**
 * A balance brought forward (D-76) ranks by its part: the fees part
 * (`metadata.part = "fees"`) with late fees, the assessments part with
 * charges.
 */
export function chargeKindOf(requestType: string | null | undefined, part?: string | null): ChargeKind {
  if (requestType === "balance_forward") return part === "fees" ? "late_fee" : "charge";
  return requestType === "late_fee" || requestType === "interest" || requestType === "collection_cost" ? requestType : "charge";
}

/** A charge row's `metadata.part` (Directus may hand metadata back as text). */
export function chargePartOf(metadata: unknown): string | null {
  let m = metadata;
  if (typeof m === "string") {
    try {
      m = JSON.parse(m);
    } catch {
      return null;
    }
  }
  return m && typeof m === "object" ? (((m as { part?: unknown }).part as string | undefined) ?? null) : null;
}

/**
 * A charge row as the billing worker's held-credit path reads it (its own
 * rows, numbers as dollars): what is left, its fund, its rank (a brought-
 * forward fees part ranks as a late fee, chargeKindOf). Pure, for the worker
 * and its test (4.6).
 */
export function creditChargeOf(c: {
  id: unknown;
  member: unknown;
  fund?: unknown;
  amount?: unknown;
  amount_paid?: unknown;
  due_date?: string | null;
  request_type?: string | null;
  metadata?: unknown;
  date_created?: string | null;
}): AllocCharge & { memberId: string } {
  const ref = (v: unknown): string | null => (v && typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : v ? String(v) : null);
  return {
    id: String(c.id),
    memberId: String(ref(c.member)),
    fundId: ref(c.fund),
    remainingCents: Math.max(0, cents(c.amount ?? 0) - cents(c.amount_paid ?? 0)),
    dueDate: c.due_date ?? null,
    requestType: c.request_type ?? null,
    part: chargePartOf(c.metadata),
    createdAt: c.date_created ?? null,
  };
}

export interface OrderRules {
  /** Lines of these kinds are always part of a payment and cannot be unticked (D-61). */
  pinned: readonly ChargeKind[];
}

/** Only Florida's order pins: an owner cannot steer a payment past interest and fees by unticking (D-61). */
export const ORDER_RULES: Record<ApplyOrder, OrderRules> = {
  due_date_then_type: { pinned: [] },
  due_date_only: { pinned: [] },
  fees_last: { pinned: [] },
  interest_first: { pinned: ["interest", "late_fee", "collection_cost"] },
};

export type AllocKind = "payment" | "credit" | "credit_applied" | "refund";

/** A charge as the allocator reads it. */
export interface AllocCharge {
  id: string;
  /** Null reads as the org's operating fund. */
  fundId: string | null;
  remainingCents: number;
  dueDate: string | null;
  requestType?: string | null;
  /** A balance brought forward's part (`metadata.part`): "fees" ranks with late fees. */
  part?: string | null;
  createdAt?: string | null;
}

/** One allocation row to write. `chargeId` is null for the credit side. */
export interface AllocLine {
  kind: AllocKind;
  chargeId: string | null;
  fundId: string;
  /** Negative for refunds and the credit side of `credit_applied`. */
  amountCents: number;
}

/** An allocation row already written for one transaction. */
export interface StoredAlloc {
  kind: AllocKind;
  chargeId: string | null;
  fundId: string;
  amountCents: number;
  /** The charge's due date, for newest-due-first reversal. */
  dueDate?: string | null;
  requestType?: string | null;
  createdAt?: string | null;
}

const isFee = (o: { requestType?: string | null; part?: string | null }) => chargeKindOf(o.requestType, o.part) === "late_fee";
const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);

/** Null due dates sort last: a charge with no date is the newest. */
function byDue(a: string | null | undefined, b: string | null | undefined): number {
  const da = day(a);
  const db = day(b);
  if (da === db) return 0;
  if (da === null) return 1;
  if (db === null) return -1;
  return da < db ? -1 : 1;
}

type Orderable = { id?: string | null; chargeId?: string | null; dueDate?: string | null; requestType?: string | null; part?: string | null; createdAt?: string | null };

function tieBreak(a: Orderable, b: Orderable): number {
  const ca = a.createdAt ?? "";
  const cb = b.createdAt ?? "";
  if (ca !== cb) return ca < cb ? -1 : 1;
  const ia = String(a.id ?? a.chargeId ?? "");
  const ib = String(b.id ?? b.chargeId ?? "");
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/**
 * `interest_first`'s rank (§19.4): interest 1, late fees (and a brought-forward
 * fees part) 2, collection costs 3, dues and assessments (and a brought-forward
 * assessments part) 4, fines and anything else 5.
 */
export function interestFirstRank(o: { requestType?: string | null; part?: string | null }): number {
  const kind = chargeKindOf(o.requestType, o.part);
  if (kind === "interest") return 1;
  if (kind === "late_fee") return 2;
  if (kind === "collection_cost") return 3;
  return o.requestType === "monthly_dues" || o.requestType === "assessment" || o.requestType === "balance_forward" ? 4 : 5;
}

/** Comparator for the order a payment is applied in. */
export function applyOrderCompare(order: ApplyOrder): (a: Orderable, b: Orderable) => number {
  return (a, b) => {
    if (order === "interest_first") {
      const r = interestFirstRank(a) - interestFirstRank(b);
      if (r !== 0) return r;
    }
    if (order === "fees_last") {
      const fa = isFee(a) ? 1 : 0;
      const fb = isFee(b) ? 1 : 0;
      if (fa !== fb) return fa - fb;
    }
    const d = byDue(a.dueDate, b.dueDate);
    if (d !== 0) return d;
    if (order === "due_date_then_type") {
      const fa = isFee(a) ? 1 : 0;
      const fb = isFee(b) ? 1 : 0;
      if (fa !== fb) return fa - fb;
    }
    return tieBreak(a, b);
  };
}

const whole = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);

/** Fill charges in apply order; returns the lines and what was left over. */
function fill(
  amountCents: number,
  charges: AllocCharge[],
  order: ApplyOrder,
  operatingFundId: string,
  kind: AllocKind,
): { lines: AllocLine[]; leftCents: number } {
  let left = whole(amountCents);
  const lines: AllocLine[] = [];
  for (const c of [...charges].sort(applyOrderCompare(order))) {
    if (left <= 0) break;
    const take = Math.min(whole(c.remainingCents), left);
    if (take <= 0) continue;
    lines.push({ kind, chargeId: c.id, fundId: c.fundId ?? operatingFundId, amountCents: take });
    left -= take;
  }
  return { lines, leftCents: left };
}

/**
 * Split a payment across charges. `lines` holds one `payment` line per charge
 * paid and, when anything is left, one `credit` line on the operating fund, so
 * the lines always sum to the payment. `creditCents` repeats that leftover.
 */
export function allocatePayment(input: {
  amountCents: number;
  charges: AllocCharge[];
  order?: ApplyOrder;
  operatingFundId: string;
}): { lines: AllocLine[]; creditCents: number } {
  const { lines, leftCents } = fill(input.amountCents, input.charges, input.order ?? DEFAULT_APPLY_ORDER, input.operatingFundId, "payment");
  if (leftCents > 0) lines.push({ kind: "credit", chargeId: null, fundId: input.operatingFundId, amountCents: leftCents });
  return { lines, creditCents: leftCents };
}

/**
 * Apply a member's unapplied credit to open charges. Each charge paid gets a
 * positive `credit_applied` line in its fund; one negative `credit_applied`
 * line on the operating fund takes the same total off the credit. Credit the
 * charges cannot use stays credit (no line).
 */
export function applyCredit(
  creditCents: number,
  charges: AllocCharge[],
  order: ApplyOrder,
  operatingFundId: string,
): AllocLine[] {
  const { lines } = fill(creditCents, charges, order, operatingFundId, "credit_applied");
  const used = lines.reduce((s, l) => s + l.amountCents, 0);
  if (used > 0) lines.push({ kind: "credit_applied", chargeId: null, fundId: operatingFundId, amountCents: -used });
  return lines;
}

/** Credit a member still holds from one transaction (its `credit` rows less what was applied or refunded). */
export interface HeldCredit {
  transactionId: string;
  memberId: string;
  cents: number;
  /** The transaction's day, oldest credit applied first. */
  date?: string | null;
}

const refOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/**
 * Held credit per (transaction, member), from allocation rows: the rows with
 * no charge (`credit` in; the credit side of `credit_applied` and credit
 * refunds out). A `credit_applied` row must carry the transaction its credit
 * came from (`transaction` is required, and a later refund of that transaction
 * then reaches the charges its credit paid), so credit is held per transaction.
 */
export function heldCreditByTransaction(
  rows: Array<{ transaction?: unknown; member?: unknown; payment_request?: unknown; amount: unknown; date?: string | null }>,
): HeldCredit[] {
  const held = new Map<string, HeldCredit>();
  for (const r of rows) {
    if (refOf(r.payment_request) != null) continue;
    const transactionId = refOf(r.transaction);
    const memberId = refOf(r.member);
    if (!transactionId || !memberId) continue;
    const key = `${transactionId}|${memberId}`;
    const cur = held.get(key) ?? { transactionId, memberId, cents: 0, date: null };
    cur.cents += cents(r.amount);
    const d = day(r.date);
    if (d && (!cur.date || d < cur.date)) cur.date = d;
    held.set(key, cur);
  }
  return [...held.values()].filter((h) => h.cents > 0);
}

/** One transaction's credit applied to its member's charges: the lines to write under that transaction. */
export interface CreditApplication {
  transactionId: string;
  memberId: string;
  lines: AllocLine[];
}

/**
 * Apply every member's held credit to their open charges (`applyCredit`, in
 * the community's apply order), oldest credit first. Each application's lines
 * net to zero, so a transaction's allocations still sum to what it holds.
 */
export function planCreditApplications(
  credits: HeldCredit[],
  charges: Array<AllocCharge & { memberId: string }>,
  order: ApplyOrder,
  operatingFundId: string,
): CreditApplication[] {
  const remaining = new Map(charges.map((c) => [c.id, whole(c.remainingCents)]));
  const byMember = new Map<string, Array<AllocCharge & { memberId: string }>>();
  for (const c of charges) {
    const list = byMember.get(c.memberId) ?? [];
    list.push(c);
    byMember.set(c.memberId, list);
  }
  const oldestFirst = [...credits].sort((a, b) => {
    const d = byDue(a.date, b.date);
    if (d !== 0) return d;
    return a.transactionId < b.transactionId ? -1 : a.transactionId > b.transactionId ? 1 : 0;
  });
  const out: CreditApplication[] = [];
  for (const cr of oldestFirst) {
    const open = (byMember.get(cr.memberId) ?? [])
      .map((c) => ({ ...c, remainingCents: remaining.get(c.id) ?? 0 }))
      .filter((c) => c.remainingCents > 0);
    if (!open.length) continue;
    const lines = applyCredit(cr.cents, open, order, operatingFundId);
    if (!lines.length) continue;
    for (const l of lines) if (l.chargeId) remaining.set(l.chargeId, (remaining.get(l.chargeId) ?? 0) - l.amountCents);
    out.push({ transactionId: cr.transactionId, memberId: cr.memberId, lines });
  }
  return out;
}

/**
 * How much of each open charge a member's held credit will pay when it is
 * applied (the owner's Pay amount nets this), in cents by charge id.
 */
export function creditCoverage(creditCents: number, charges: AllocCharge[], order: ApplyOrder): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of applyCredit(creditCents, charges, order, "")) if (l.chargeId) out.set(l.chargeId, l.amountCents);
  return out;
}

/**
 * What a payment of `amountCents` pays, in the community's order, after held
 * credit (D-60): each charge is netted by what the credit will pay of it
 * (`creditCoverage` over all of the member's open charges), then the ticked
 * ones are filled by `allocatePayment`, the function the booking uses. The
 * quote calls this; no caller fills charges with a loop of its own.
 */
export function planPayment(input: {
  /** All of the member's open charges (credit spreads over them). */
  charges: AllocCharge[];
  /** The ticked ones, plus any pinned (D-61). */
  chargeIds: string[];
  /** The subtotal: at most what the ticked charges owe after credit. */
  amountCents: number;
  heldCreditCents: number;
  order: ApplyOrder;
  operatingFundId: string;
}): { lines: AllocLine[]; creditCoverCents: Map<string, number>; creditCents: number } {
  const all = input.charges.map((c) => ({ ...c, remainingCents: whole(c.remainingCents) }));
  const creditCoverCents = creditCoverage(whole(input.heldCreditCents), all, input.order);
  const ticked = new Set(input.chargeIds);
  const netted = all
    .filter((c) => ticked.has(c.id))
    .map((c) => ({ ...c, remainingCents: c.remainingCents - Math.min(creditCoverCents.get(c.id) ?? 0, c.remainingCents) }));
  const { lines, creditCents } = allocatePayment({ amountCents: input.amountCents, charges: netted, order: input.order, operatingFundId: input.operatingFundId });
  return { lines, creditCoverCents, creditCents };
}

/**
 * Take a refund back off one transaction's allocations: unapplied credit
 * first, then charges newest due first (the reverse of the apply order). Each
 * charge or the credit gives back at most what it still holds after earlier
 * refunds. Lines are negative `refund` lines. A refund larger than everything
 * held returns only what is held; the caller compares the sum.
 */
export function reverseAllocations(refundCents: number, lines: StoredAlloc[]): AllocLine[] {
  let left = whole(refundCents);
  const out: AllocLine[] = [];
  if (left <= 0) return out;

  // What the credit side holds, per fund (credit rows always sit in Operating,
  // but keep the fund they were written with).
  const creditHeld = new Map<string, number>();
  const chargeHeld = new Map<string, { held: number; fundId: string; meta: Orderable }>();
  for (const l of lines) {
    if (l.chargeId == null) {
      creditHeld.set(l.fundId, (creditHeld.get(l.fundId) ?? 0) + l.amountCents);
    } else {
      const cur = chargeHeld.get(l.chargeId);
      if (cur) {
        cur.held += l.amountCents;
        if (l.kind !== "refund") cur.fundId = l.fundId;
      } else {
        chargeHeld.set(l.chargeId, {
          held: l.amountCents,
          fundId: l.fundId,
          meta: { chargeId: l.chargeId, dueDate: l.dueDate ?? null, requestType: l.requestType ?? null, createdAt: l.createdAt ?? null },
        });
      }
    }
  }

  for (const [fundId, held] of creditHeld) {
    if (left <= 0) break;
    const back = Math.min(Math.max(0, held), left);
    if (back <= 0) continue;
    out.push({ kind: "refund", chargeId: null, fundId, amountCents: -back });
    left -= back;
  }

  const forward = applyOrderCompare(DEFAULT_APPLY_ORDER);
  const newestFirst = [...chargeHeld.entries()].sort((a, b) => forward(b[1].meta, a[1].meta));
  for (const [chargeId, { held, fundId }] of newestFirst) {
    if (left <= 0) break;
    const back = Math.min(Math.max(0, held), left);
    if (back <= 0) continue;
    out.push({ kind: "refund", chargeId, fundId, amountCents: -back });
    left -= back;
  }
  return out;
}

/** A charge as `chargeUpdates` reads it: Directus money in dollars. */
export interface ChargeForUpdate {
  id: string;
  amount: unknown;
  amount_paid?: unknown;
  due_date?: string | null;
}

/**
 * The `payment_requests` updates that follow from allocation lines (dollars,
 * as Directus stores them). Lines without a charge are skipped. `amount_paid`
 * stays between 0 and the charge's amount.
 */
export function chargeUpdates(
  lines: AllocLine[],
  charges: ChargeForUpdate[],
  nowIso: string = new Date().toISOString(),
): Array<{ id: string; amount_paid: number; amount_remaining: number; status: ReturnType<typeof requestStatusAfter> }> {
  const delta = new Map<string, number>();
  for (const l of lines) {
    if (l.chargeId == null) continue;
    delta.set(l.chargeId, (delta.get(l.chargeId) ?? 0) + l.amountCents);
  }
  const out: Array<{ id: string; amount_paid: number; amount_remaining: number; status: ReturnType<typeof requestStatusAfter> }> = [];
  for (const c of charges) {
    const d = delta.get(c.id);
    if (d === undefined) continue;
    const amountCents = Math.max(0, cents(c.amount));
    const paidCents = Math.min(amountCents, Math.max(0, cents(c.amount_paid) + d));
    const amount_paid = fromCents(paidCents);
    out.push({
      id: c.id,
      amount_paid,
      amount_remaining: fromCents(amountCents - paidCents),
      status: requestStatusAfter({ amount: fromCents(amountCents), due_date: c.due_date ?? null }, amount_paid, nowIso),
    });
  }
  return out;
}

/** A line the recorder picked: this much of the payment to this charge. */
export interface AllocPick {
  chargeId: string;
  cents: number;
}

/**
 * Split a payment by lines the recorder chose (docs/spec-receivables.md §5,
 * Decided 8): the sheet proposes `allocatePayment`'s split and the recorder may
 * change it, so the server re-checks every line here. Each pick becomes a
 * `payment` line in its charge's fund; whatever the picks leave of the amount
 * is one `credit` line on the operating fund, so the lines sum to the payment.
 *
 * Errors (any one returns no lines): an amount that is not a positive whole
 * number of cents, a pick that is not, a charge not in `charges`, the same
 * charge twice, a pick over what its charge still owes, picks over the amount.
 */
/**
 * Under an order that pins kinds (interest_first: § 718.116(3), § 720.3085,
 * D-44, D-61), a split staff enter may not put money on a lower rank, or leave
 * credit, while a pinned charge of a higher rank stays unpaid: the first such
 * charge's id, or null when the split keeps the order (4.6). `open` is every
 * charge the payment could pay.
 */
export function pinnedLeftUnpaid(amountCents: number, picks: readonly AllocPick[], open: readonly AllocCharge[], order: ApplyOrder): string | null {
  const pinned = ORDER_RULES[order]?.pinned ?? [];
  if (!pinned.length) return null;
  const rank = (c: AllocCharge) => {
    const i = pinned.indexOf(chargeKindOf(c.requestType, c.part));
    return i < 0 ? pinned.length : i;
  };
  const byId = new Map(open.map((c) => [c.id, c]));
  const paid = new Map<string, number>();
  let picked = 0;
  for (const p of picks) {
    if (p.cents <= 0) continue;
    paid.set(p.chargeId, (paid.get(p.chargeId) ?? 0) + p.cents);
    picked += p.cents;
  }
  // The lowest rank that takes money; credit left over ranks below every charge.
  let lowest = amountCents > picked ? pinned.length + 1 : -1;
  for (const id of paid.keys()) {
    const c = byId.get(id);
    if (c) lowest = Math.max(lowest, rank(c));
  }
  const skipped = [...open]
    .filter((c) => rank(c) < pinned.length && rank(c) < lowest && (paid.get(c.id) ?? 0) < whole(c.remainingCents))
    .sort(applyOrderCompare(order));
  return skipped[0]?.id ?? null;
}

export function allocateExplicit(input: {
  amountCents: number;
  picks: AllocPick[];
  charges: AllocCharge[];
  operatingFundId: string;
}): { lines: AllocLine[]; creditCents: number; errors: string[] } {
  const errors: string[] = [];
  const amount = input.amountCents;
  if (!Number.isInteger(amount) || amount <= 0) errors.push("The amount must be more than zero.");

  const byId = new Map(input.charges.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const lines: AllocLine[] = [];
  let picked = 0;
  for (const p of input.picks) {
    const id = String(p.chargeId ?? "");
    if (seen.has(id)) {
      errors.push(`Charge ${id} is picked more than once.`);
      continue;
    }
    seen.add(id);
    const charge = byId.get(id);
    if (!charge) {
      errors.push(`Charge ${id} is not one of this member's open charges.`);
      continue;
    }
    if (!Number.isInteger(p.cents) || p.cents <= 0) {
      errors.push(`The amount for charge ${id} must be more than zero.`);
      continue;
    }
    if (p.cents > whole(charge.remainingCents)) {
      errors.push(`The amount for charge ${id} is more than it still owes.`);
      continue;
    }
    picked += p.cents;
    lines.push({ kind: "payment", chargeId: id, fundId: charge.fundId ?? input.operatingFundId, amountCents: p.cents });
  }
  if (Number.isInteger(amount) && amount > 0 && picked > amount) errors.push("The lines add up to more than the payment.");
  if (errors.length) return { lines: [], creditCents: 0, errors };

  const creditCents = amount - picked;
  if (creditCents > 0) lines.push({ kind: "credit", chargeId: null, fundId: input.operatingFundId, amountCents: creditCents });
  return { lines, creditCents, errors };
}
