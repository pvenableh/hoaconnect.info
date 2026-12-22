/**
 * Writing `payment_allocations` (docs/spec-funds.md §2, §5, build step 5).
 *
 * The Stripe webhook and `POST /api/org/payments/record` book money here: the
 * split itself is `core/shared/funds/allocate.ts` (allocatePayment,
 * reverseAllocations, chargeUpdates); this file only reads what those need,
 * writes the lines as rows, and moves the charges.
 *
 * Every read is through the organization filter: a charge id from another
 * community is never credited.
 */
import { planLineOf } from "#core/shared/billing/payment-plan";
import { createItems, readItems, updateItem } from "@directus/sdk";
import { postLedger } from "#core/server/utils/ledger-writer";
import { operatingFundId } from "#core/server/utils/funds";
import {
  DEFAULT_APPLY_ORDER,
  allocatePayment,
  asApplyOrder,
  chargePartOf,
  planPayment,
  reverseAllocations,
  heldCreditByTransaction,
  planCreditApplications,
  type AllocCharge,
  type AllocKind,
  type AllocLine,
  type AllocPick,
  type ApplyOrder,
  type StoredAlloc,
} from "#core/shared/funds/allocate";

// Moved to the pure module (D-66); re-exported for the routes that import it from here.
export { asApplyOrder };
import { cents, fromCents } from "#core/shared/money/charge-corrections";
import { allocationDedupeKey, creditApplicationRows, fundsDedupeKeysOn, isRecordNotUnique, onUnlessOff } from "#core/shared/funds/dedupe";
import { requestStatusAfter } from "#core/shared/billing/refund";
import { excessShare, settleCharge } from "#core/shared/funds/settle";
import { unappliedCredit } from "#core/shared/funds/balances";
import { BACKFILL_TX_FIELDS, backfillDate, chargeIdsOf, isAllocationBooking, type BackfillTx } from "#core/shared/funds/backfill";
import { backfillOne, type BackfillOutcome } from "#core/shared/funds/backfill-run";

type Client = { request: (cmd: any) => Promise<any> };

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** A charge as the allocation writers read it. */
export interface AllocChargeRow {
  id: string;
  organization?: unknown;
  status?: string | null;
  amount?: unknown;
  amount_paid?: unknown;
  due_date?: string | null;
  date_created?: string | null;
  request_type?: string | null;
  fund?: unknown;
  paid_at?: string | null;
  amount_remaining?: unknown;
  /** Carries `allocated_cents` (core/shared/funds/settle.ts). */
  metadata?: unknown;
}

export const ALLOC_CHARGE_FIELDS = [
  "id", "organization", "status", "amount", "amount_paid", "amount_remaining", "due_date", "date_created", "request_type", "fund", "paid_at",
  "metadata",
];

/** The charges among `ids` that belong to this organization. */
export async function readChargesForAllocation(directus: Client, orgId: string, ids: string[]): Promise<AllocChargeRow[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!orgId || !unique.length) return [];
  const rows = ((await directus.request(
    readItems("payment_requests" as never, {
      filter: { id: { _in: unique }, organization: { _eq: orgId } },
      fields: ALLOC_CHARGE_FIELDS,
      limit: -1,
    } as any),
  )) ?? []) as AllocChargeRow[];
  return rows.filter((r) => unique.includes(String(r.id)));
}

/** Charges an online payment can still pay (as pay-quote.ts reads them for the quote). */
export const OPEN_CHARGE_STATUSES = ["active", "overdue", "partially_paid"];

/**
 * What an online payment is booked against (docs/spec-payments-owner.md
 * §2.8.2, D-60): the member's open charges and held credit, read as the
 * quote read them, so `planPayment` here makes the quote's lines. The charges
 * the payment names are read too, open or not, through the org filter.
 */
export interface OnlineBooking {
  heldCreditCents: number;
  /** The member's open charges plus the ones the payment names (ALLOC_CHARGE_FIELDS). */
  allCharges: AllocChargeRow[];
}

export async function readOnlineBooking(directus: Client, orgId: string, memberId: string | null, chargeIds: string[]): Promise<OnlineBooking> {
  const ids = [...new Set(chargeIds.filter(Boolean))];
  if (!orgId || !memberId) {
    return { heldCreditCents: 0, allCharges: await readChargesForAllocation(directus, orgId, ids) };
  }
  const [charges, credit] = await Promise.all([
    directus.request(
      readItems("payment_requests" as never, {
        filter: {
          _and: [
            { organization: { _eq: orgId } },
            {
              _or: [
                { _and: [{ member: { _eq: memberId } }, { status: { _in: OPEN_CHARGE_STATUSES } }] },
                ...(ids.length ? [{ id: { _in: ids } }] : []),
              ],
            },
          ],
        },
        fields: ALLOC_CHARGE_FIELDS,
        limit: -1,
      } as any),
    ) as Promise<AllocChargeRow[] | null>,
    directus.request(
      readItems("payment_allocations" as never, {
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, payment_request: { _null: true } },
        fields: ["member", "payment_request", "amount"],
        limit: -1,
      } as any),
    ) as Promise<any[] | null>,
  ]);
  return { heldCreditCents: unappliedCredit((credit ?? []) as any[]).get(memberId) ?? 0, allCharges: charges ?? [] };
}

/**
 * The community's apply order (`hoa_organizations.allocation_order`, Q2), the
 * default when unset, unknown or unreadable: a failed read never stops money
 * being booked.
 */
export async function readAllocationOrder(directus: Client, orgId: string): Promise<ApplyOrder> {
  try {
    const rows = ((await directus.request(
      readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } }, fields: ["allocation_order"], limit: 1 } as any),
    )) ?? []) as Array<{ allocation_order?: string | null }>;
    return asApplyOrder(Array.isArray(rows) ? rows[0]?.allocation_order : null);
  } catch {
    return DEFAULT_APPLY_ORDER;
  }
}

/** What the allocator reads from a charge. A canceled charge owes nothing. */
export function toAllocCharge(c: AllocChargeRow): AllocCharge {
  const owed = c.status === "canceled" ? 0 : Math.max(0, cents(c.amount) - cents(c.amount_paid));
  return {
    id: String(c.id),
    fundId: idOf(c.fund),
    remainingCents: owed,
    dueDate: c.due_date ?? null,
    requestType: c.request_type ?? null,
    part: chargePartOf(c.metadata),
    createdAt: c.date_created ?? null,
  };
}

export interface AllocContext {
  orgId: string;
  transactionId: string;
  memberId: string | null;
  /** YYYY-MM-DD. */
  date: string;
  refundRef?: string | null;
  /**
   * The ref the refund rows' dedupe keys are built from, when it is not
   * `refundRef`: an offline reversal keys by its place in the transaction's
   * reversals (`offline:<tx>:n<k>`), so two reversals planned from the same
   * rows collide (review finding 5).
   */
  dedupeRef?: string | null;
}

/**
 * Lines as `payment_allocations` rows, in dollars. With `dedupe` (on unless
 * FUNDS_DEDUPE_KEYS=0) each row carries its replay key (core/shared/funds/dedupe.ts).
 */
export function allocationRows(lines: AllocLine[], ctx: AllocContext, dedupe: boolean = fundsDedupeKeysOn()) {
  return lines.map((l) => ({
    organization: ctx.orgId,
    transaction: ctx.transactionId,
    payment_request: l.chargeId,
    fund: l.fundId,
    member: ctx.memberId,
    kind: l.kind,
    amount: fromCents(l.amountCents),
    date: ctx.date,
    refund_ref: ctx.refundRef ?? null,
    ...(dedupe ? { dedupe_key: allocationDedupeKey(l, { ...ctx, refundRef: ctx.dedupeRef ?? ctx.refundRef }) } : {}),
  }));
}

/**
 * Write the lines in one request (they land together or not at all). Returns
 * "replayed" when a unique key refused them: another delivery of the same
 * work already booked these rows.
 */
async function writeRows(directus: Client, lines: AllocLine[], ctx: AllocContext, dedupe: boolean = fundsDedupeKeysOn()): Promise<"written" | "replayed" | "none"> {
  if (!lines.length) return "none";
  try {
    await directus.request(createItems("payment_allocations" as never, allocationRows(lines, ctx, dedupe) as any));
    return "written";
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    console.log(`[allocations] transaction ${ctx.transactionId}${ctx.refundRef ? ` refund ${ctx.refundRef}` : ""}: already booked by another delivery`);
    return "replayed";
  }
}

/** An allocation row on a charge, as settling reads it. */
interface OnChargeRow {
  id?: unknown;
  transaction?: unknown;
  payment_request?: unknown;
  kind?: AllocKind;
  amount: unknown;
  date_created?: string | null;
}

async function readOnCharges(directus: Client, orgId: string, ids: string[]): Promise<OnChargeRow[]> {
  return ((await directus.request(
    readItems("payment_allocations" as never, {
      filter: { payment_request: { _in: ids }, organization: { _eq: orgId } },
      fields: ["id", "transaction", "payment_request", "kind", "amount", "date_created"],
      limit: -1,
    } as any),
  )) ?? []) as OnChargeRow[];
}

/** Replay keys of the lines that move a charge's excess to credit. */
const excessKey = (transactionId: string, l: AllocLine, chargeId: string) =>
  l.chargeId ? `pay:${transactionId}:${l.chargeId}:over` : `pay:${transactionId}:credit:over:${chargeId}`;

/**
 * Settle every charge the lines touch from the ABSOLUTE sum of its
 * allocations (core/shared/funds/settle.ts), from a fresh read, never by a
 * delta (review finding 4): two bookings racing on one charge both write the
 * same number, and a booking resent after a crash writes it again.
 *
 * With `trim` (a payment booking), what a charge would take past its amount is
 * moved off the charge to the member's credit in the same booking: a negative
 * `payment` line on the charge and a `credit` line in Operating. Only the
 * money that arrived last gives way (`excessShare`), so of two racing bookings
 * only one moves it.
 *
 * Returns the charges now paid in full (so the caller can close any waiver
 * still open on them) and the excess lines it wrote.
 */
export async function applyChargeUpdates(
  directus: Client,
  orgId: string,
  lines: AllocLine[],
  opts: { trim?: { ctx: AllocContext; operatingFundId: string }; nowIso?: string } = {},
): Promise<{ paidChargeIds: string[]; excessLines: AllocLine[] }> {
  const nowIso = opts.nowIso ?? new Date().toISOString();
  // In the lines' order (apply order for a payment, newest first for a refund).
  const order = [...new Set(lines.map((l) => l.chargeId).filter((x): x is string => !!x))];
  if (!order.length) return { paidChargeIds: [], excessLines: [] };
  const charges = await readChargesForAllocation(directus, orgId, order);
  let onCharges = await readOnCharges(directus, orgId, order);

  const booking = new Map<string, number>();
  for (const l of lines) if (l.chargeId) booking.set(l.chargeId, (booking.get(l.chargeId) ?? 0) + l.amountCents);
  const sums = () => {
    const m = new Map<string, number>();
    for (const r of onCharges) {
      const id = idOf(r.payment_request);
      if (id) m.set(id, (m.get(id) ?? 0) + cents(r.amount));
    }
    return m;
  };
  let sum = sums();
  const byId = new Map(charges.map((c) => [String(c.id), c]));

  const excessLines: AllocLine[] = [];
  if (opts.trim) {
    const { ctx, operatingFundId } = opts.trim;
    const pairs: Array<{ line: AllocLine; chargeId: string }> = [];
    for (const id of order) {
      const c = byId.get(id);
      if (!c) continue;
      const s = settleCharge(c, sum.get(id) ?? 0, booking.get(id) ?? 0, nowIso);
      if (s.excessCents <= 0) continue;
      const rows = onCharges.filter((r) => idOf(r.payment_request) === id);
      const share = excessShare(rows, s.excessCents, (r) => idOf((r as OnChargeRow).transaction) === ctx.transactionId && (r as OnChargeRow).kind === "payment");
      if (share <= 0) continue;
      const fundId = lines.find((l) => l.chargeId === id)?.fundId ?? idOf(c.fund) ?? operatingFundId;
      pairs.push({ line: { kind: "payment", chargeId: id, fundId, amountCents: -share }, chargeId: id });
      pairs.push({ line: { kind: "credit", chargeId: null, fundId: operatingFundId, amountCents: share }, chargeId: id });
    }
    if (pairs.length) {
      const dedupe = fundsDedupeKeysOn();
      const rows = pairs.map((p) => ({
        ...allocationRows([p.line], ctx, false)[0],
        ...(dedupe ? { dedupe_key: excessKey(ctx.transactionId, p.line, p.chargeId) } : {}),
      }));
      try {
        await directus.request(createItems("payment_allocations" as never, rows as any));
        console.warn(`[allocations] transaction ${ctx.transactionId}: ${pairs.length / 2} charge(s) paid past their amount; the excess is the member's credit`);
      } catch (e) {
        if (!isRecordNotUnique(e)) throw e;
      }
      excessLines.push(...pairs.map((p) => p.line));
      for (const p of pairs) if (p.line.chargeId) booking.set(p.chargeId, (booking.get(p.chargeId) ?? 0) + p.line.amountCents);
      onCharges = await readOnCharges(directus, orgId, order);
      sum = sums();
    }
  }

  const paid: string[] = [];
  for (const id of order) {
    const c = byId.get(id);
    if (!c) continue;
    // A canceled charge stays canceled and owes nothing: a refund of money it
    // once took moves what it was paid, never reopens it as owed.
    const s = settleCharge(c, sum.get(id) ?? 0, booking.get(id) ?? 0, nowIso);
    if (s.patch) await directus.request(updateItem("payment_requests" as never, id, s.patch as any));
    if (c.status !== "canceled" && s.patch?.status === "paid") paid.push(id);
  }
  // A plan's installments (7.1b): paid off, or owing again after a refund. Read
  // only when one is among them; the billing worker catches up if this fails.
  const ofPlans = order.filter((id) => planLineOf(byId.get(id)?.metadata));
  if (ofPlans.length) {
    try {
      await (await import("./payment-plans")).syncPlansOfCharges(orgId, ofPlans);
    } catch (e) {
      console.error("[allocations] payment plan not brought up to date:", e);
    }
  }
  return { paidChargeIds: paid, excessLines };
}

/**
 * Book one payment: split it across `chargeIds` (this org's only), write the
 * lines (an overpayment is a `credit` line in Operating, never extra on a
 * charge), then move the charges. The caller guards replays: this runs once
 * per transaction.
 *
 * With `lines` (the record route's split, already checked by allocateExplicit
 * or allocatePayment against `charges`) nothing is split here: the lines are
 * written as given, after a check that they sum to the payment and name only
 * `charges`.
 */
export async function allocateTransaction(
  directus: Client,
  input: AllocContext & {
    amountCents: number;
    chargeIds: string[];
    /** The charges, when the caller already read them (ALLOC_CHARGE_FIELDS, through the org filter). */
    charges?: AllocChargeRow[];
    /** The community's apply order, when the caller already read it. */
    order?: ApplyOrder;
    /** The split, when the caller already made it: written as given. */
    lines?: AllocLine[];
    /**
     * An online payment (D-60): split with `planPayment` over the member's
     * open charges after held credit, as the quote split it, so the booked
     * lines are the preview's. Offline payments keep `allocatePayment` on
     * what each charge owes (the recorder sees the split before saving).
     */
    online?: OnlineBooking;
    /**
     * Two deliveries may book this same transaction at once (a pending bank
     * payment flipped to succeeded: no unique insert stands in front of it).
     * The rows always carry their keys, whatever FUNDS_DEDUPE_KEYS says (the
     * field is live on every instance that has pending rows), and the
     * transaction's own rows are looked for after the charges are read: a
     * delivery that read charges another one already settled would split
     * differently, so its keys would not collide (spec-payments-exact §3).
     */
    concurrentBooking?: boolean;
  },
): Promise<{ lines: AllocLine[]; creditCents: number; paidChargeIds: string[]; replayed: boolean }> {
  let charges: AllocChargeRow[];
  let lines: AllocLine[];
  let creditCents: number;
  let fundId: string;
  if (input.lines) {
    charges = input.charges ?? (await readChargesForAllocation(directus, input.orgId, input.chargeIds));
    const known = new Set(charges.map((c) => String(c.id)));
    const total = input.lines.reduce((s, l) => s + l.amountCents, 0);
    if (total !== input.amountCents || input.lines.some((l) => l.chargeId && !known.has(l.chargeId))) {
      throw new Error(`[allocations] transaction ${input.transactionId}: lines do not match the payment or its charges`);
    }
    lines = input.lines;
    creditCents = lines.filter((l) => l.kind === "credit").reduce((s, l) => s + l.amountCents, 0);
    fundId = lines.find((l) => l.kind === "credit")?.fundId ?? (await operatingFundId(input.orgId, directus));
  } else if (input.online) {
    const [opId, order] = await Promise.all([operatingFundId(input.orgId, directus), input.order ?? readAllocationOrder(directus, input.orgId)]);
    const all = input.online.allCharges.filter((c) => !c.organization || idOf(c.organization) === input.orgId);
    const named = new Set(input.chargeIds.map(String));
    fundId = opId;
    ({ lines, creditCents } = planPayment({
      charges: all.map(toAllocCharge),
      chargeIds: [...named],
      amountCents: input.amountCents,
      heldCreditCents: input.online.heldCreditCents,
      order,
      operatingFundId: fundId,
    }));
  } else {
    const [read, opId, order] = await Promise.all([
      input.charges ?? readChargesForAllocation(directus, input.orgId, input.chargeIds),
      operatingFundId(input.orgId, directus),
      input.order ?? readAllocationOrder(directus, input.orgId),
    ]);
    charges = read;
    fundId = opId;
    ({ lines, creditCents } = allocatePayment({
      amountCents: input.amountCents,
      charges: charges.map(toAllocCharge),
      order,
      operatingFundId: fundId,
    }));
  }
  const readBooked = async () =>
    ((await directus.request(
      readItems("payment_allocations" as never, {
        filter: { transaction: { _eq: input.transactionId }, organization: { _eq: input.orgId }, kind: { _in: ["payment", "credit"] } },
        fields: ["kind", "amount", "payment_request", "fund"],
        limit: -1,
      } as any),
    )) ?? []) as StoredRow[];
  const replayOf = (stored: StoredRow[]) => {
    const booked = stored.map(asLine);
    const credit = booked.filter((l) => l.kind === "credit").reduce((s, l) => s + l.amountCents, 0);
    return { lines: booked, creditCents: credit, paidChargeIds: [], replayed: true };
  };
  if (input.concurrentBooking) {
    // Rows are written before charges are settled, so a charge read as settled
    // by this transaction means its rows are already there.
    const already = await readBooked();
    if (already.length) {
      console.log(`[allocations] transaction ${input.transactionId}: already booked by another delivery`);
      return replayOf(already);
    }
  }
  if ((await writeRows(directus, lines, input, input.concurrentBooking ? true : fundsDedupeKeysOn())) === "replayed") {
    // Another delivery booked this transaction and moves its charges: report
    // what it booked, move nothing.
    return replayOf(await readBooked());
  }
  const { paidChargeIds, excessLines } = await applyChargeUpdates(directus, input.orgId, lines, {
    trim: { ctx: input, operatingFundId: fundId },
  });
  const excessCredit = excessLines.filter((l) => l.kind === "credit").reduce((s, l) => s + l.amountCents, 0);
  // Fund ledger (spec-fund-ledger §8): the payment and its allocations are in; post them in this request.
  await postLedger(directus as never, input.orgId);
  return { lines: [...lines, ...excessLines], creditCents: creditCents + excessCredit, paidChargeIds, replayed: false };
}

/** A `payment_allocations` row of one transaction, as the reversal reads it. */
export interface StoredRow {
  kind: AllocKind;
  amount: unknown;
  payment_request?: unknown;
  fund: unknown;
  refund_ref?: string | null;
}

export const STORED_ALLOC_FIELDS = ["kind", "amount", "payment_request", "fund", "refund_ref"];

export const asLine = (r: StoredRow): AllocLine => ({
  kind: r.kind,
  chargeId: idOf(r.payment_request),
  fundId: String(idOf(r.fund)),
  amountCents: cents(r.amount),
});

/**
 * A reversal by the charges an admin picked (docs/spec-receivables.md §4):
 * each pick takes back at most what this transaction still holds on that
 * charge, in that charge's fund; whatever the picks leave of the amount comes
 * back off the credit it still holds. The mirror of `allocateExplicit`. Pure.
 *
 * Errors (any one returns no lines): a pick on a charge this payment holds
 * nothing on, the same charge twice, a pick that is not a positive whole
 * number of cents or is over what the charge holds, picks over the amount, or
 * a rest the held credit cannot cover.
 */
export function reversePicked(
  refundCents: number,
  picks: AllocPick[],
  stored: Array<Pick<AllocLine, "kind" | "chargeId" | "fundId" | "amountCents">>,
): { lines: AllocLine[]; errors: string[] } {
  const errors: string[] = [];
  if (!Number.isInteger(refundCents) || refundCents <= 0) errors.push("The amount must be more than zero.");
  const onCharge = new Map<string, { held: number; fundId: string }>();
  const creditHeld = new Map<string, number>();
  for (const l of stored) {
    if (l.chargeId == null) {
      creditHeld.set(l.fundId, (creditHeld.get(l.fundId) ?? 0) + l.amountCents);
      continue;
    }
    const cur = onCharge.get(l.chargeId) ?? { held: 0, fundId: l.fundId };
    cur.held += l.amountCents;
    if (l.kind !== "refund") cur.fundId = l.fundId;
    onCharge.set(l.chargeId, cur);
  }
  const lines: AllocLine[] = [];
  const seen = new Set<string>();
  let picked = 0;
  for (const p of picks) {
    const id = String(p.chargeId ?? "");
    if (seen.has(id)) {
      errors.push(`Charge ${id} is picked more than once.`);
      continue;
    }
    seen.add(id);
    const on = onCharge.get(id);
    if (!on || on.held <= 0) {
      errors.push(`This payment holds nothing on charge ${id}.`);
      continue;
    }
    if (!Number.isInteger(p.cents) || p.cents <= 0) {
      errors.push(`The amount for charge ${id} must be more than zero.`);
      continue;
    }
    if (p.cents > on.held) {
      errors.push(`The amount for charge ${id} is more than this payment put on it.`);
      continue;
    }
    picked += p.cents;
    lines.push({ kind: "refund", chargeId: id, fundId: on.fundId, amountCents: -p.cents });
  }
  if (Number.isInteger(refundCents) && picked > refundCents) errors.push("The lines add up to more than the amount reversed.");
  if (errors.length) return { lines: [], errors };

  let left = refundCents - picked;
  const credit: AllocLine[] = [];
  for (const [fundId, held] of creditHeld) {
    if (left <= 0) break;
    const back = Math.min(Math.max(0, held), left);
    if (back <= 0) continue;
    credit.push({ kind: "refund", chargeId: null, fundId, amountCents: -back });
    left -= back;
  }
  if (left > 0) return { lines: [], errors: ["The lines and the credit this payment still holds come to less than the amount reversed."] };
  // Credit first, as reverseAllocations writes it.
  return { lines: [...credit, ...lines], errors };
}

/** A reversal whose rows collided with another reversal's (review finding 5): refused, never booked twice. */
export class ReversalConflictError extends Error {
  constructor(message = "Another reversal of this payment was saved at the same moment.") {
    super(message);
    this.name = "ReversalConflictError";
  }
}

const readTxRows = async (directus: Client, orgId: string, transactionId: string): Promise<StoredRow[]> =>
  ((await directus.request(
    readItems("payment_allocations" as never, {
      filter: { transaction: { _eq: transactionId }, organization: { _eq: orgId } },
      fields: STORED_ALLOC_FIELDS,
      limit: -1,
    } as any),
  )) ?? []) as StoredRow[];

/**
 * Take a refund back off one transaction's allocations (credit first, then
 * newest due first, Q11), as `refund` rows keyed by `refundRef`. The charges
 * are then settled from their allocations (applyChargeUpdates), so a refund
 * whose rows are already written (a run that stopped before the transaction
 * was updated) only settles the charges again: one that already moved stays
 * where it is (review finding 3). The webhook runs this before it writes the
 * transaction's net, so a failure here is retried by Stripe.
 *
 * A transaction with no `payment`/`credit` rows is completed first
 * (`completeBooking`): booked before allocations existed, it is backfilled
 * from its charges; an unfinished booking is finished. Its refund then
 * reopens its charges as it always did (review finding 1).
 */
export async function reverseTransaction(
  directus: Client,
  input: AllocContext & {
    refundCents: number;
    refundRef: string;
    /**
     * Stripe's cumulative refunded amount on the charge, with `refundRef`'s
     * prefix (`<charge id>:`): the reversal is capped at this less what refund
     * rows under that prefix already took back, so a refund whose rows were
     * written by a run that then failed is never taken back again by a later one.
     */
    refundedToDateCents?: number;
    /**
     * The charges an admin picked to take the reversal back from (an offline
     * reversal, docs/spec-receivables.md §4): `reversePicked` instead of
     * credit first, newest due first. The caller has already checked them
     * against the same rows; a pick that no longer fits throws.
     */
    picks?: AllocPick[];
    /** The transaction's allocation rows, when the caller already read them (STORED_ALLOC_FIELDS). */
    rows?: StoredRow[];
  },
): Promise<{ lines: AllocLine[]; paidChargeIds: string[]; concurrent: boolean }> {
  let rows = input.rows ?? (await readTxRows(directus, input.orgId, input.transactionId));
  if (!rows.some((r) => r.kind === "payment" || r.kind === "credit")) {
    const done = await completeBooking(directus, { orgId: input.orgId, transactionId: input.transactionId });
    if (done.mode !== "none") rows = await readTxRows(directus, input.orgId, input.transactionId);
  }
  if (!rows.length) {
    console.warn(`[allocations] transaction ${input.transactionId} has no allocations; refund reverses no charge`);
    return { lines: [], paidChargeIds: [], concurrent: false };
  }
  const chargeIds = [...new Set(rows.map((r) => idOf(r.payment_request)).filter((x): x is string => !!x))];

  const already = rows.filter((r) => r.kind === "refund" && r.refund_ref === input.refundRef);
  let lines: AllocLine[];
  if (already.length) {
    // A resend after a run that wrote the rows but stopped before every charge
    // settled (or before the transaction's net was written): settle again.
    lines = already.map(asLine);
  } else {
    const charges = await readChargesForAllocation(directus, input.orgId, chargeIds);
    const meta = new Map(charges.map((c) => [String(c.id), c]));
    const stored: StoredAlloc[] = rows.map((r) => {
      const line = asLine(r);
      const c = line.chargeId ? meta.get(line.chargeId) : undefined;
      return { ...line, dueDate: c?.due_date ?? null, requestType: c?.request_type ?? null, createdAt: c?.date_created ?? null };
    });
    let refundCents = input.refundCents;
    if (input.refundedToDateCents != null) {
      const prefix = input.refundRef.slice(0, input.refundRef.lastIndexOf(":") + 1);
      const taken = -rows
        .filter((r) => r.kind === "refund" && !!prefix && String(r.refund_ref ?? "").startsWith(prefix))
        .reduce((s, r) => s + cents(r.amount), 0);
      refundCents = Math.max(0, Math.min(refundCents, input.refundedToDateCents - taken));
    }
    if (input.picks) {
      const picked = reversePicked(refundCents, input.picks, stored);
      if (picked.errors.length) throw new Error(`[allocations] refund ${input.refundRef}: ${picked.errors[0]}`);
      lines = picked.lines;
    } else {
      lines = reverseAllocations(refundCents, stored);
    }
    const back = -lines.reduce((s, l) => s + l.amountCents, 0);
    if (back < refundCents) {
      console.warn(`[allocations] refund ${input.refundRef}: ${refundCents - back} cents more than the allocations held`);
    }
    if ((await writeRows(directus, lines, input)) === "replayed") {
      // A unique key refused the rows. Under this refund_ref: another delivery
      // of this refund wrote them a moment ago; settle the charges from a
      // fresh read (the same numbers it writes). The caller writes no net and
      // no ledger entry; the delivery that wrote the rows does. Under another
      // ref (an offline reversal keyed by its place, finding 5): a different
      // reversal planned from the same rows got there first; refuse.
      const written = (await readTxRows(directus, input.orgId, input.transactionId)).filter(
        (r) => r.kind === "refund" && r.refund_ref === input.refundRef,
      );
      if (!written.length) throw new ReversalConflictError();
      const { paidChargeIds } = await applyChargeUpdates(directus, input.orgId, written.map(asLine));
      return { lines: written.map(asLine), paidChargeIds, concurrent: true };
    }
  }
  const { paidChargeIds } = await applyChargeUpdates(directus, input.orgId, lines);
  return { lines, paidChargeIds, concurrent: false };
}

/**
 * Write the `payment`/`credit` rows of a transaction booked before
 * allocations existed (core/shared/funds/backfill.ts): split across the
 * charges it names by what they show paid that no allocation carries, the
 * rest credit, and the reversal of what was already refunded. Charges do not
 * move: the old booking moved them. A transaction that already has
 * `payment`/`credit` rows is left alone (`already`); the rows are one request,
 * keyed as a live booking would be, so a run racing another writes nothing.
 * In a dry run nothing is written, so `claimed` (cents by charge id) carries
 * the capacity earlier transactions of the same run would have taken.
 */
export async function backfillTransaction(
  directus: Client,
  tx: BackfillTx,
  opts: { operatingFundId?: string; order?: ApplyOrder; claimed?: Map<string, number>; dryRun?: boolean } = {},
): Promise<{ lines: AllocLine[]; refundLines: AllocLine[]; written: BackfillOutcome }> {
  const orgId = String(idOf(tx.organization) ?? "");
  const [fundId, order] = await Promise.all([
    opts.operatingFundId ?? operatingFundId(orgId, directus),
    opts.order ?? readAllocationOrder(directus, orgId),
  ]);
  const out = await backfillOne(directus, { ...tx, organization: orgId }, { operatingFundId: fundId, order, claimed: opts.claimed, dryRun: opts.dryRun });
  return { lines: out.plan?.lines ?? [], refundLines: out.plan?.refundLines ?? [], written: out.outcome };
}

/**
 * Complete an unfinished booking (review findings 1, 6 and 8): the one helper
 * the offline record route's replay, the Stripe webhook's duplicate delivery
 * and `reverseTransaction` call when a transaction exists with no `payment` or
 * `credit` rows.
 *
 * - Rows exist: nothing to do (`already`).
 * - The transaction carries the app's allocation mark (backfill.ts
 *   ALLOCATION_MARK) and is succeeded: an earlier request wrote it and then
 *   failed before its rows. Its charges never moved, so the booking is
 *   finished by `allocateTransaction` (with the caller's split when given),
 *   keyed so a racing finisher is refused (`booked`).
 * - Otherwise it was booked before allocations existed: backfilled
 *   (`backfilled`), charges untouched.
 *
 * Throws when the write fails: the caller answers with an error and the
 * client or Stripe retries.
 */
export async function completeBooking(
  directus: Client,
  input: {
    orgId: string;
    transactionId: string;
    /** The transaction, when the caller already read it (BACKFILL_TX_FIELDS, through the org filter). */
    tx?: BackfillTx;
    /** The record route's split for this payment, when it is the same request again. */
    lines?: AllocLine[];
    charges?: AllocChargeRow[];
    order?: ApplyOrder;
    /** The allocations' date (YYYY-MM-DD) when finishing: the record route's day received. */
    date?: string;
    /**
     * An online payment finished on a resend: booked as the first delivery
     * would have (D-60), on the dues part only (`amountCents`, the owner's
     * fee is never allocated).
     */
    online?: OnlineBooking;
    amountCents?: number;
    /** The charges an online payment pays, when more than its `charge_ids` (pay ahead's months, spec-payments-owner §2.9.2). */
    chargeIds?: string[];
  },
): Promise<
  | { mode: "none" | "already" | "backfilled" }
  | { mode: "booked"; lines: AllocLine[]; creditCents: number; paidChargeIds: string[]; replayed: boolean }
> {
  const tx =
    input.tx ??
    (((await directus.request(
      readItems("payment_transactions" as never, {
        filter: { id: { _eq: input.transactionId }, organization: { _eq: input.orgId } },
        fields: BACKFILL_TX_FIELDS,
        limit: 1,
      } as any),
    )) ?? []) as BackfillTx[])[0];
  if (!tx || !["succeeded", "refunded"].includes(String(tx.status)) || cents(tx.amount) <= 0) return { mode: "none" };
  const booked = ((await directus.request(
    readItems("payment_allocations" as never, {
      filter: { transaction: { _eq: input.transactionId }, organization: { _eq: input.orgId }, kind: { _in: ["payment", "credit"] } },
      fields: ["id"],
      limit: 1,
    } as any),
  )) ?? []) as unknown[];
  if (booked.length) return { mode: "already" };

  if (isAllocationBooking(tx.metadata) && tx.status === "succeeded") {
    console.warn(`[allocations] transaction ${input.transactionId} was written without its allocations; finishing the booking`);
    const out = await allocateTransaction(directus, {
      orgId: input.orgId,
      transactionId: input.transactionId,
      memberId: idOf(tx.member),
      date: input.date ?? backfillDate(tx),
      amountCents: input.amountCents ?? cents(tx.amount),
      chargeIds: input.charges ? input.charges.map((c) => String(c.id)) : (input.chargeIds ?? chargeIdsOf(tx)),
      ...(input.charges ? { charges: input.charges } : {}),
      ...(input.online && !input.lines ? { online: input.online } : {}),
      ...(input.order ? { order: input.order } : {}),
      ...(input.lines ? { lines: input.lines } : {}),
    });
    return { mode: "booked", ...out };
  }
  const out = await backfillTransaction(directus, { ...tx, organization: input.orgId });
  console.warn(`[allocations] transaction ${input.transactionId} was booked before allocations; backfilled (${out.written})`);
  return { mode: "backfilled" };
}

/**
 * `[{ fund, amount }]` per fund of what went onto charges, for the ledger
 * payload (payment_recorded); the credit is the payload's own `credit`.
 */
export function allocationsByFund(lines: AllocLine[]): Array<{ fund: string; amount: number }> {
  const sum = new Map<string, number>();
  for (const l of lines) if (l.chargeId) sum.set(l.fundId, (sum.get(l.fundId) ?? 0) + l.amountCents);
  return [...sum].map(([fund, c]) => ({ fund, amount: fromCents(c) }));
}

/** Today, or a timestamp's day, as YYYY-MM-DD. */
export const allocationDate = (at?: string | number | Date | null) => {
  const d = at == null ? new Date() : new Date(at);
  return (Number.isFinite(d.getTime()) ? d : new Date()).toISOString().slice(0, 10);
};

/**
 * Whether `payment_transactions` carries the Phase 3 fields (`method`,
 * `reference`, `received_on`, `deposit`, `recorded_by`) and `payment_deposits`
 * exists (docs/spec-receivables.md §2). On by default: `pnpm create:receivables`
 * is applied live (2026-12-05). RECEIVABLES_FIELDS=0 turns it off, for an
 * instance without them: the record route then keeps the method, reference
 * and day received in `notes` and takes no deposit.
 */
export const receivablesFieldsOn = (env: Record<string, string | undefined> = process.env): boolean =>
  onUnlessOff(env.RECEIVABLES_FIELDS);

// ── The QuickBooks mirror (docs/spec-quickbooks.md §2, core/server/quickbooks/sync.ts) ──

/** A mirror line, its charge resolved to an id, with its replay key (core/shared/funds/dedupe.ts qboAllocationDedupeKey). */
export interface MirrorAllocLine extends AllocLine {
  dedupeKey: string;
}

/**
 * A mirror booking or reversal as `payment_allocations` rows, in dollars.
 * Every row carries its booking unit and number as `refund_ref`
 * (`<unit>:v<seq>`, qboBookingRef): the sync reads a transaction's units back
 * from its rows, so what is stored is the truth after a crash. With `dedupe`
 * (FUNDS_DEDUPE_KEYS=1) each row also carries its unique replay key.
 */
export function mirrorAllocationRows(
  lines: MirrorAllocLine[],
  ctx: { orgId: string; transactionId: string; memberId: string | null; date: string; unitRef: string },
  dedupe: boolean = fundsDedupeKeysOn(),
) {
  return lines.map((l) => ({
    organization: ctx.orgId,
    transaction: ctx.transactionId,
    payment_request: l.chargeId,
    fund: l.fundId,
    member: ctx.memberId,
    kind: l.kind,
    amount: fromCents(l.amountCents),
    date: ctx.date,
    refund_ref: ctx.unitRef,
    ...(dedupe ? { dedupe_key: l.dedupeKey } : {}),
  }));
}

/**
 * A mirrored charge settled from every allocation on it (`allocatedCents`,
 * bookings less reversals), not moved by a delta: a pass that stopped after
 * writing rows is set right by the next. Null when the row already says so.
 * A canceled charge stays canceled; only what it was paid moves.
 */
export function chargeSettlement(
  c: AllocChargeRow & { amount_remaining?: unknown },
  allocatedCents: number,
  nowIso: string = new Date().toISOString(),
): Record<string, unknown> | null {
  const amountCents = Math.max(0, cents(c.amount));
  const paidCents = Math.min(amountCents, Math.max(0, Math.round(allocatedCents)));
  if (c.status === "canceled") return cents(c.amount_paid) === paidCents ? null : { amount_paid: fromCents(paidCents) };
  const status = requestStatusAfter({ amount: fromCents(amountCents), due_date: c.due_date ?? null }, fromCents(paidCents), nowIso);
  const same =
    cents(c.amount_paid) === paidCents &&
    c.amount_remaining != null &&
    cents(c.amount_remaining) === amountCents - paidCents &&
    c.status === status &&
    (status === "paid") === !!c.paid_at;
  if (same) return null;
  return {
    amount_paid: fromCents(paidCents),
    amount_remaining: fromCents(amountCents - paidCents),
    status,
    paid_at: status === "paid" ? c.paid_at || nowIso : null,
  };
}

/**
 * Apply one transaction's held credit to its member's open charges now, in
 * the community's apply order (package 4.4a, an approved credit "applied to
 * what they owe now"): the billing worker's step (planCreditApplications) for
 * one credit, as `credit_applied` rows under that transaction with the
 * worker's replay keys, then the charges settled from their allocations. A
 * run racing the worker writes nothing twice: one application per balance
 * (payment_allocations.application_key, 4.12), whatever charges each planned.
 * Returns the cents applied.
 */
export async function applyCreditNow(
  directus: Client,
  input: { orgId: string; transactionId: string; memberId: string; date: string; operatingFundId: string; order: ApplyOrder },
): Promise<{ appliedCents: number; paidChargeIds: string[] }> {
  const [held, open] = await Promise.all([
    directus.request(
      readItems("payment_allocations" as never, {
        filter: { organization: { _eq: input.orgId }, transaction: { _eq: input.transactionId }, payment_request: { _null: true } },
        fields: ["transaction", "member", "payment_request", "amount", "date"],
        limit: -1,
      } as any),
    ) as Promise<any[] | null>,
    directus.request(
      readItems("payment_requests" as never, {
        filter: { organization: { _eq: input.orgId }, member: { _eq: input.memberId }, status: { _in: OPEN_CHARGE_STATUSES } },
        fields: ALLOC_CHARGE_FIELDS,
        limit: -1,
      } as any),
    ) as Promise<AllocChargeRow[] | null>,
  ]);
  const credits = heldCreditByTransaction(held ?? []).filter((c) => c.memberId === input.memberId);
  const charges = (open ?? []).map((c) => ({ ...toAllocCharge(c), memberId: input.memberId }));
  const plans = planCreditApplications(credits, charges, input.order, input.operatingFundId);
  const dedupe = fundsDedupeKeysOn();
  let appliedCents = 0;
  const paidChargeIds: string[] = [];
  for (const plan of plans) {
    const heldBefore = credits.find((c) => c.transactionId === plan.transactionId)?.cents ?? 0;
    try {
      await directus.request(
        createItems("payment_allocations" as never, creditApplicationRows(plan, { orgId: input.orgId, date: input.date, heldCentsBefore: heldBefore, dedupe }) as any),
      );
    } catch (e) {
      if (!isRecordNotUnique(e)) throw e;
      // The worker applied it a moment ago: settle the charges from the rows it wrote.
    }
    const r = await applyChargeUpdates(directus, input.orgId, plan.lines);
    paidChargeIds.push(...r.paidChargeIds);
    appliedCents += plan.lines.filter((l) => l.chargeId).reduce((s, l) => s + l.amountCents, 0);
  }
  return { appliedCents, paidChargeIds };
}

/**
 * A refund that failed after it was booked (a bank refund Stripe could not
 * send, docs/spec-payments-desk.md §6.4): its `refund` rows (`refundRef`) are
 * booked back, line for line, as positive `refund` rows under
 * `refund-failed:<refund id>`, and the charges settled again. Written once:
 * the rows carry their own replay keys. Returns the cents put back, or null
 * when there was nothing under `refundRef` (a refund booked another way).
 */
export async function rebookReversal(
  directus: Client,
  input: { orgId: string; transactionId: string; memberId: string | null; refundRef: string; rebookRef: string; date: string },
): Promise<{ cents: number; paidChargeIds: string[]; replayed: boolean } | null> {
  const rows = await readTxRows(directus, input.orgId, input.transactionId);
  const reversed = rows.filter((r) => r.kind === "refund" && r.refund_ref === input.refundRef);
  if (!reversed.length) return null;
  const already = rows.some((r) => r.kind === "refund" && r.refund_ref === input.rebookRef);
  const lines = reversed.map(asLine).map((l) => ({ ...l, amountCents: -l.amountCents }));
  const ctx: AllocContext = { orgId: input.orgId, transactionId: input.transactionId, memberId: input.memberId, date: input.date, refundRef: input.rebookRef };
  const written = already ? "replayed" : await writeRows(directus, lines, ctx);
  const { paidChargeIds } = await applyChargeUpdates(directus, input.orgId, lines);
  return { cents: lines.reduce((s, l) => s + l.amountCents, 0), paidChargeIds, replayed: written === "replayed" };
}
