/**
 * Money nobody can name (docs/spec-payments-desk.md §18.1, D-39; package 4.8).
 * A `payment_transactions` row with `unidentified: true`, no household and no
 * allocations until somebody assigns it, or it goes back (a bounced check: the
 * reverse route marks it `refunded` with `net_amount` 0). Pure: what counts as unnamed, the
 * figures the screens show, the words of a refused assignment, and the split an
 * assignment books. Integer cents.
 */
import { allocateExplicit, allocatePayment, type AllocCharge, type AllocLine, type AllocPick, type ApplyOrder } from "../funds/allocate";
import { cents } from "./charge-corrections";

/** `metadata` key on a row still unnamed: the backfill never books it (backfill-run.ts). */
export const UNIDENTIFIED_MARK = "unidentified";

export const isUnidentified = (t: { unidentified?: unknown } | null | undefined): boolean => t?.unidentified === true;

/** How many payments need a name, and what they come to. */
export function unidentifiedTotals(rows: ReadonlyArray<{ amount?: unknown }> | null | undefined): { count: number; cents: number } {
  const list = rows ?? [];
  return { count: list.length, cents: list.reduce((s, r) => s + cents(r.amount), 0) };
}

/** "Pat Lee assigned this payment to Jane Smith a moment ago." */
export const alreadyAssignedWords = (by: string | null | undefined, to: string | null | undefined): string =>
  `${by?.trim() || "Someone"} assigned this payment to ${to?.trim() || "another household"} a moment ago.`;

/**
 * The split an assignment books: the recorder's lines (each checked again), or
 * the amount across the household's open charges in the community's apply
 * order; what is left over is its credit.
 */
export function assignPlan(input: {
  amountCents: number;
  /** The household's charges that may be paid. */
  charges: readonly AllocCharge[];
  /** Null: the usual order. */
  picks: readonly AllocPick[] | null;
  order: ApplyOrder;
  operatingFundId: string;
}): { lines: AllocLine[]; creditCents: number; errors: string[] } {
  const charges = [...input.charges];
  if (input.picks) {
    return allocateExplicit({ amountCents: input.amountCents, picks: [...input.picks], charges, operatingFundId: input.operatingFundId });
  }
  return { ...allocatePayment({ amountCents: input.amountCents, charges, order: input.order, operatingFundId: input.operatingFundId }), errors: [] };
}

/** Why a payment nobody had named was sent back, as the reverse route stored it; else null. */
export function reversedReason(metadata: unknown): string | null {
  let m = metadata;
  if (typeof m === "string") {
    try {
      m = JSON.parse(m);
    } catch {
      return null;
    }
  }
  const reason = (m as { reversed_reason?: unknown } | null | undefined)?.reversed_reason;
  return typeof reason === "string" ? reason : null;
}
