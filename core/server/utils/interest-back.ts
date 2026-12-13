/**
 * Take back the interest posted for days after a late-entered payment was
 * received (core/shared/billing/interest-back.ts; package 4.9c). Offline
 * records and Assign call it once the payment is booked, and again on a replay.
 *
 * The excess is one credit memo (`method: credit_memo`, so never money in)
 * keyed `interest_back_<payment>`, which the unique intent id keeps single,
 * with a `credit` row applied by the held-credit path (applyCreditNow) dated
 * the day received. A replay finishes what is missing and adds nothing. A full
 * reversal of the payment reverses the memo too; a partial one (4.6) reverses
 * it and works the figure again on what the payment still holds, as a memo
 * keyed by that reversal (`interest_back_<payment>:<reversal>`).
 */
import { createItem, createItems, readItems, updateItem } from "@directus/sdk";
import {
  ALLOC_CHARGE_FIELDS,
  OPEN_CHARGE_STATUSES,
  STORED_ALLOC_FIELDS,
  allocationRows,
  allocationDate,
  applyCreditNow,
  reverseTransaction,
  toAllocCharge,
  type StoredRow,
} from "#core/server/utils/allocations";
import { operatingFundId } from "#core/server/utils/funds";
import { rateHistoryOf } from "#core/shared/billing/interest";
import { interestTakeBackCents } from "#core/shared/billing/interest-back";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import type { ApplyOrder } from "#core/shared/funds/allocate";
import { cents, fromCents } from "#core/shared/money/charge-corrections";
import { formatCalendarDay } from "#core/shared/calendar-day";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export const interestBackIntentId = (transactionId: string) => `interest_back_${transactionId}`;

/** Every memo this payment's late entry made: the first, and one per partial reversal since. */
async function memosOf(orgId: string, transactionId: string): Promise<Array<{ id: string; status: string; intent: string; amount: unknown }>> {
  const directus = getTypedDirectus();
  const rows = ((await directus.request(
    readItems("payment_transactions" as never, {
      filter: { organization: { _eq: orgId }, stripe_payment_intent_id: { _starts_with: interestBackIntentId(transactionId) } },
      fields: ["id", "status", "stripe_payment_intent_id", "amount"],
      limit: -1,
    } as never),
  )) ?? []) as any[];
  const base = interestBackIntentId(transactionId);
  return rows
    .filter((r) => r.stripe_payment_intent_id === base || String(r.stripe_payment_intent_id).startsWith(`${base}:`))
    .map((r) => ({ id: String(r.id), status: String(r.status), intent: String(r.stripe_payment_intent_id), amount: r.amount }));
}

/**
 * The payment was reversed (a bounced check): the interest it took off is
 * owed again, so its memos are reversed with it (all but `except`, the one a
 * partial reversal is about to make). Returns the cents returned; a replay
 * finds the memos already reversed and adds nothing.
 */
export async function returnInterestTakenBack(input: { orgId: string; transactionId: string; memberId: string; date: string; except?: string }): Promise<number> {
  const { orgId, transactionId, memberId, date } = input;
  const directus = getTypedDirectus();
  let total = 0;
  for (const memo of await memosOf(orgId, transactionId)) {
    if (memo.status !== "succeeded" || memo.intent === input.except) continue;
    const rows = ((await directus.request(
      readItems("payment_allocations" as never, { filter: { organization: { _eq: orgId }, transaction: { _eq: memo.id } }, fields: [...STORED_ALLOC_FIELDS], limit: -1 } as never),
    )) ?? []) as StoredRow[];
    const held = rows.reduce((s, r) => s + cents(r.amount), 0);
    if (held > 0) {
      const ref = `offline:${memo.id}:returned`;
      const done = await reverseTransaction(directus, { orgId, transactionId: memo.id, memberId, date, refundCents: held, refundRef: ref, dedupeRef: ref, rows });
      for (const id of done.paidChargeIds) await closeWaiversOfPaidCharge(orgId, id);
    }
    await directus.request(updateItem("payment_transactions" as never, memo.id, { net_amount: 0, status: "refunded" } as never));
    total += Math.max(0, held);
  }
  return total;
}

export async function takeBackInterest(input: {
  orgId: string;
  /** The payment just booked. */
  transactionId: string;
  memberId: string;
  /** YYYY-MM-DD. */
  receivedOn: string;
  order: ApplyOrder;
  recordedBy: string | null;
  /**
   * Set after a partial reversal (its rows' place, `n<k>`): the figure is
   * worked again on what the payment still holds on each charge, and the
   * earlier memos are reversed first.
   */
  afterReversal?: string;
}): Promise<number> {
  const { orgId, transactionId, memberId, receivedOn, order, afterReversal } = input;
  if (!receivedOn) return 0;
  const directus = getTypedDirectus();
  const read = async (collection: string, filter: Record<string, unknown>, fields: string[]) =>
    ((await directus.request(readItems(collection as never, { filter, fields, limit: -1 } as never))) ?? []) as any[];
  const org = { organization: { _eq: orgId } };

  // What this payment put on each charge, as it was booked.
  const paid = new Map<string, number>();
  const own = await read("payment_allocations", { ...org, transaction: { _eq: transactionId } }, ["payment_request", "amount", "kind"]);
  // A payment since reversed earns nothing back on a replayed record: only
  // the reversal itself works the figure again.
  if (!afterReversal && own.some((a) => a.kind === "refund")) return 0;
  for (const a of own.filter((r) => r.kind === "payment" || (afterReversal && r.kind === "refund"))) {
    const charge = idOf(a.payment_request);
    if (charge) paid.set(charge, (paid.get(charge) ?? 0) + cents(a.amount));
  }
  for (const [charge, c] of paid) if (c <= 0) paid.delete(charge);

  const intent = afterReversal ? `${interestBackIntentId(transactionId)}:${afterReversal}` : interestBackIntentId(transactionId);
  const memos = afterReversal ? await memosOf(orgId, transactionId) : [];
  const memo = afterReversal
    ? memos.find((m) => m.intent === intent)
    : (await read("payment_transactions", { ...org, stripe_payment_intent_id: { _eq: intent } }, ["id", "amount"]))[0];
  // A partial reversal: what the earlier memos took back is owed again before it is worked anew.
  if (afterReversal && !memo) {
    if (!memos.some((m) => m.status === "succeeded")) return 0;
    await returnInterestTakenBack({ orgId, transactionId, memberId, date: allocationDate(), except: intent });
  }
  if (!paid.size) return 0;

  const interest = (
    await read("payment_requests", { ...org, member: { _eq: memberId }, request_type: { _eq: "interest" }, status: { _neq: "canceled" } }, [
      "id", "source_id", "amount", "period_start", "period_end",
    ])
  ).filter((c) => c.period_start && String(c.period_end ?? "").slice(0, 10) > receivedOn && paid.has(String(idOf(c.source_id))));
  if (!interest.length) return 0;

  let memoId = memo ? String(memo.id) : null;
  let backCents = memo ? cents(memo.amount) : 0;
  const booked = memoId ? await read("payment_allocations", { ...org, transaction: { _eq: memoId } }, ["id"]) : [];

  const operating = await operatingFundId(orgId, directus);
  if (!memo) {
    const parentIds = [...new Set(interest.map((c) => String(idOf(c.source_id))))];
    const [parents, allocs, open, orgRows] = await Promise.all([
      read("payment_requests", { ...org, id: { _in: parentIds } }, ["id", "amount", "due_date"]),
      read("payment_allocations", { ...org, payment_request: { _in: parentIds } }, ["payment_request", "amount", "date", "transaction"]),
      read("payment_requests", { ...org, member: { _eq: memberId }, status: { _in: OPEN_CHARGE_STATUSES } }, [...ALLOC_CHARGE_FIELDS]),
      read("hoa_organizations", { id: { _eq: orgId } }, ["interest_rate_history"]),
    ]);
    // Not this payment's, nor what its earlier memos put back and took off again.
    const skip = new Set([transactionId, ...memos.map((m) => m.id)]);
    const others = new Map<string, Array<{ date: string; cents: number }>>();
    for (const a of allocs) {
      const charge = idOf(a.payment_request);
      if (!charge || !a.date || skip.has(String(idOf(a.transaction)))) continue;
      others.set(charge, [...(others.get(charge) ?? []), { date: String(a.date).slice(0, 10), cents: cents(a.amount) }]);
    }
    backCents = interestTakeBackCents({
      lines: interest.map((c) => ({ parent: String(idOf(c.source_id)), cents: cents(c.amount), from: String(c.period_start).slice(0, 10), to: String(c.period_end).slice(0, 10) })),
      parents: new Map(parents.filter((p) => p.due_date).map((p) => [String(p.id), { dueDate: String(p.due_date).slice(0, 10), amountCents: cents(p.amount) }])),
      others,
      paid,
      receivedOn,
      history: rateHistoryOf(orgRows[0]?.interest_rate_history),
      open: open.map(toAllocCharge),
      order,
    });
    if (backCents <= 0) return 0;
    try {
      const made = (await directus.request(
        createItem("payment_transactions" as never, {
          organization: orgId,
          member: memberId,
          amount: fromCents(backCents),
          currency: "usd",
          method: "credit_memo",
          status: "succeeded",
          stripe_payment_intent_id: intent,
          received_on: receivedOn,
          recorded_by: input.recordedBy,
          description: "Interest taken back",
          notes: `Interest after ${formatCalendarDay(receivedOn)} taken back`,
        } as never),
      )) as { id?: string };
      memoId = made?.id ? String(made.id) : null;
    } catch (e) {
      // A request racing this one made it: it books it too.
      if (!isRecordNotUnique(e)) throw e;
      return backCents;
    }
  }
  if (!memoId) throw new Error("The interest credit was not written.");

  if (!booked.length) {
    try {
      await directus.request(
        createItems(
          "payment_allocations" as never,
          allocationRows([{ kind: "credit", chargeId: null, fundId: operating, amountCents: backCents }], { orgId, transactionId: memoId, memberId, date: receivedOn }) as never,
        ),
      );
    } catch (e) {
      if (!isRecordNotUnique(e)) throw e;
    }
  }
  const applied = await applyCreditNow(directus as never, { orgId, transactionId: memoId, memberId, date: receivedOn, operatingFundId: operating, order });
  for (const id of applied.paidChargeIds) await closeWaiversOfPaidCharge(orgId, id);
  return backCents;
}
