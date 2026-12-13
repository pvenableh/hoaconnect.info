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
 *     QuickBooks mirror    qbo:<realm>:<Entity>:<id>[:via:<payment>]:v<seq>[:rev]:<charge key | credit:<fund>>
 *   payment_requests.dedupe_key
 *     assessment charges   assessment:<key>:<member>:<unit>:<installment>
 *     QuickBooks charges   qbo:<realm>:Invoice:<id>:<fund>
 *     every other charge   null (Postgres allows many NULLs under UNIQUE)
 *   payment_transactions.stripe_payment_intent_id
 *     QuickBooks mirror    qbo_<realm>_<Entity>_<id>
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
 * - A QuickBooks booking (docs/spec-quickbooks.md §2, core/shared/quickbooks/
 *   mirror.ts) is numbered per booking unit: `v<seq>` goes up by one each time
 *   the unit is booked again, so a rebooking after a reversal never collides
 *   with the rows it replaced, and two runs planning from the same state agree
 *   on the number. Its reversal carries `refund_ref = <unit>:v<seq>`.
 *
 * The keys are written unless FUNDS_DEDUPE_KEYS=0: the fields exist live
 * (2026-12-05). On an instance where the script has not run, set it to 0, or
 * a write naming them fails.
 */
import type { AllocLine } from "./allocate";

/** An env switch that is on unless set to 0, false or off. */
export const onUnlessOff = (v: string | undefined): boolean => !["0", "false", "off"].includes(String(v ?? "").trim().toLowerCase());

/**
 * Whether to write `dedupe_key`. On by default: the unique fields are applied
 * on the live instance (2026-12-05). FUNDS_DEDUPE_KEYS=0 turns it off, for an
 * instance where `pnpm create:funds-dedupe` has not run.
 */
export const fundsDedupeKeysOn = (env: Record<string, string | undefined> = process.env): boolean =>
  onUnlessOff(env.FUNDS_DEDUPE_KEYS);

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

/**
 * Package 4.12's replay keys (scripts/lib/replay-keys.ts). Each is one nullable
 * unique field; a second copy of the write is refused with RECORD_NOT_UNIQUE
 * and the writer reads the first.
 */
/** money_approvals.client_key: one approval per ask (`kind`, community and the sheet's key). */
export const approvalClientKey = (kind: string, orgId: string, clientKey: string): string => `${kind}:${orgId}:${clientKey}`;
/**
 * payment_transactions.dedupe_key: one payment per bank row, whoever records
 * it. `nth` counts the row's payments before this one (one after a reversal
 * was undone), so two people recording it at once compute the same key.
 */
export const bankRowPaymentKey = (rowId: string, nth: number): string => `bank_row:${rowId}:${nth}`;
/** payment_allocations.application_key: one application of a transaction's held credit from one balance. */
export const creditApplicationKey = (transactionId: string, heldCentsBefore: number): string =>
  `credit_applied:${transactionId}:${Math.round(heldCentsBefore)}`;
/**
 * One application of held credit as `payment_allocations` rows (the billing
 * worker's and `applyCreditNow`'s, in dollars). The credit side carries
 * `application_key` (4.12), written whatever `dedupe` says: two runs applying
 * the same credit from the same balance, onto the same charges or others,
 * write one application.
 */
export function creditApplicationRows(
  plan: { transactionId: string; memberId: string; lines: AllocLine[] },
  ctx: { orgId: string; date: string; heldCentsBefore: number; dedupe: boolean },
) {
  const keyed = plan.lines.find((l) => !l.chargeId) ?? plan.lines[0];
  return plan.lines.map((l) => ({
    organization: ctx.orgId,
    transaction: plan.transactionId,
    payment_request: l.chargeId,
    fund: l.fundId,
    member: plan.memberId,
    kind: l.kind,
    amount: Math.round(l.amountCents) / 100,
    date: ctx.date,
    refund_ref: null,
    ...(ctx.dedupe ? { dedupe_key: creditAppliedDedupeKey(plan.transactionId, ctx.heldCentsBefore, l) } : {}),
    ...(l === keyed ? { application_key: creditApplicationKey(plan.transactionId, ctx.heldCentsBefore) } : {}),
  }));
}

/** payment_schedules.dedupe_key: one schedule per fund per wizard submit. */
export const scheduleDedupeKey = (groupId: string, fundId: string | null | undefined): string => `${groupId}:${fundId ?? "none"}`;
/** statement_sends.send_key: one statement per household per send request. */
export const statementSendKey = (orgId: string, requestKey: string, memberId: string): string => `${orgId}:${requestKey}:${memberId}`;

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

/** QuickBooks entities the mirror copies. */
export type QboEntity = "Invoice" | "Payment" | "CreditMemo";

/**
 * The mirror's key for one QuickBooks object: `qbo:<realm>:<Entity>:<id>`, and
 * for a charge (one per invoice and fund) `qbo:<realm>:Invoice:<id>:<fund>`.
 * Also the `payment_requests.dedupe_key` of a mirrored charge.
 */
export const qboKey = (realm: string, entity: QboEntity, id: string, fundId?: string): string =>
  `qbo:${realm}:${entity}:${id}${fundId === undefined ? "" : `:${fundId}`}`;

/** `payment_transactions.stripe_payment_intent_id` of a mirrored payment or credit memo. */
export const qboIntentId = (realm: string, entity: QboEntity, id: string): string => `qbo_${realm}_${entity}_${id}`;

/** `refund_ref` of the rows that reverse booking `seq` of a mirror unit. */
export const qboBookingRef = (unitKey: string, seq: number): string => `${unitKey}:v${Math.round(seq)}`;

/** The `dedupe_key` of one mirrored allocation row: booked, or reversing that booking. */
export function qboAllocationDedupeKey(
  unitKey: string,
  seq: number,
  phase: "book" | "reverse",
  line: { chargeKey: string | null; fundId: string },
): string {
  return `${qboBookingRef(unitKey, seq)}${phase === "reverse" ? ":rev" : ""}:${line.chargeKey ?? `credit:${line.fundId}`}`;
}
