/**
 * Replay keys for the funds money paths (docs/spec-funds.md §2, "Unique key
 * for replay safety"). Pure.
 *
 * Directus can only declare single-field unique constraints, so each table
 * that must refuse a second copy of a row carries one nullable unique string,
 * `dedupe_key`, computed here (`scripts/create-funds-dedupe-keys.ts`):
 *
 *   payment_allocations.dedupe_key
 *     payment rows         pay:<transaction>:<charge | credit>
 *     refund rows          refund:<refund_ref>:<charge | credit:<fund>>
 *     credit_applied rows  credit_applied:<transaction>:<held cents before>:<charge | credit>
 *   payment_requests.dedupe_key
 *     assessment charges   assessment:<key>:<member>:<unit>:<installment>
 *     every other charge   null (Postgres allows many NULLs under UNIQUE)
 *
 * Every legitimate row gets a key no other row has; a second delivery of the
 * same work computes the same keys and its write is refused with
 * RECORD_NOT_UNIQUE, which the writer reads as "already booked".
 *
 * - A payment has one line per charge and at most one credit line.
 * - `refund_ref` is the Stripe charge id and its refunded-to-date amount, so
 *   two refunds of one charge differ; within a refund there is one line per
 *   charge and one credit line per fund.
 * - A transaction's held credit only goes down (applied or refunded, never
 *   added after the payment), so the credit held before an application tells
 *   one application of that transaction's credit from the next, while two runs
 *   planning from the same state agree on it.
 *
 * The keys are written only when FUNDS_DEDUPE_KEYS=1: until the operator has
 * run the script, the fields do not exist and a write naming them would fail.
 */
import type { AllocLine } from "./allocate";

/** Whether to write `dedupe_key` (env FUNDS_DEDUPE_KEYS=1; off by default). */
export const fundsDedupeKeysOn = (env: Record<string, string | undefined> = process.env): boolean =>
  String(env.FUNDS_DEDUPE_KEYS ?? "").trim() === "1";

/** A Directus write refused by a unique constraint. */
export function isRecordNotUnique(e: unknown): boolean {
  const err = e as { errors?: Array<{ extensions?: { code?: string } }>; code?: string } | null;
  if (Array.isArray(err?.errors) && err!.errors.some((x) => x?.extensions?.code === "RECORD_NOT_UNIQUE")) return true;
  return err?.code === "RECORD_NOT_UNIQUE";
}

type KeyLine = Pick<AllocLine, "chargeId" | "fundId">;

export const paymentDedupeKey = (transactionId: string, line: KeyLine): string =>
  `pay:${transactionId}:${line.chargeId ?? "credit"}`;

export const refundDedupeKey = (refundRef: string, line: KeyLine): string =>
  `refund:${refundRef}:${line.chargeId ?? `credit:${line.fundId}`}`;

export const creditAppliedDedupeKey = (transactionId: string, heldCentsBefore: number, line: KeyLine): string =>
  `credit_applied:${transactionId}:${Math.round(heldCentsBefore)}:${line.chargeId ?? "credit"}`;

/** The key for one allocation line, by its kind. */
export function allocationDedupeKey(
  line: AllocLine,
  ctx: { transactionId: string; refundRef?: string | null; heldCentsBefore?: number | null },
): string {
  if (line.kind === "refund") return refundDedupeKey(ctx.refundRef ?? `${ctx.transactionId}:unref`, line);
  if (line.kind === "credit_applied") return creditAppliedDedupeKey(ctx.transactionId, ctx.heldCentsBefore ?? 0, line);
  return paymentDedupeKey(ctx.transactionId, line);
}

export const assessmentDedupeKey = (key: string, memberId: string, unitId: string | null | undefined, installment: number): string =>
  `assessment:${key}:${memberId}:${unitId ?? "none"}:${installment}`;
