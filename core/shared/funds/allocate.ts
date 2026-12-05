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
import { cents, fromCents } from "#core/shared/money/charge-corrections";
import { requestStatusAfter } from "#core/shared/billing/refund";

export type ApplyOrder = "due_date_then_type" | "due_date_only" | "fees_last";
export const DEFAULT_APPLY_ORDER: ApplyOrder = "due_date_then_type";

export type AllocKind = "payment" | "credit" | "credit_applied" | "refund";

/** A charge as the allocator reads it. */
export interface AllocCharge {
  id: string;
  /** Null reads as the org's operating fund. */
  fundId: string | null;
  remainingCents: number;
  dueDate: string | null;
  requestType?: string | null;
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

const isFee = (t: string | null | undefined) => t === "late_fee";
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

type Orderable = { id?: string | null; chargeId?: string | null; dueDate?: string | null; requestType?: string | null; createdAt?: string | null };

function tieBreak(a: Orderable, b: Orderable): number {
  const ca = a.createdAt ?? "";
  const cb = b.createdAt ?? "";
  if (ca !== cb) return ca < cb ? -1 : 1;
  const ia = String(a.id ?? a.chargeId ?? "");
  const ib = String(b.id ?? b.chargeId ?? "");
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/** Comparator for the order a payment is applied in. */
export function applyOrderCompare(order: ApplyOrder): (a: Orderable, b: Orderable) => number {
  return (a, b) => {
    if (order === "fees_last") {
      const fa = isFee(a.requestType) ? 1 : 0;
      const fb = isFee(b.requestType) ? 1 : 0;
      if (fa !== fb) return fa - fb;
    }
    const d = byDue(a.dueDate, b.dueDate);
    if (d !== 0) return d;
    if (order === "due_date_then_type") {
      const fa = isFee(a.requestType) ? 1 : 0;
      const fb = isFee(b.requestType) ? 1 : 0;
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
