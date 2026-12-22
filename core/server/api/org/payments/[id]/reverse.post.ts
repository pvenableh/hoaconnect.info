/**
 * POST /api/org/payments/[id]/reverse
 *
 * Take back an offline payment, in full or in part: a returned check, money
 * handed back, a payment entered in error (docs/spec-receivables.md §4, build
 * step 6).
 *
 * Body `{ orgId, amount, reason, lines?, clientKey }`, amounts in dollars:
 *
 * - `reason` is `returned`, `refund` or `entered_in_error`.
 * - No `lines`: the amount comes back off what the payment still holds, credit
 *   first, then newest due first (reverseAllocations). With `lines`
 *   (`[{ chargeId, amount }]`): the charges the admin picked, each at most what
 *   this payment put on it; the rest comes off its held credit (reversePicked).
 * - The lines are `refund` rows on the payment with `refund_ref =
 *   offline:<transaction>:<clientKey>`, dated today; the charges move back by
 *   the same lines. A whole returned check reopens every charge it paid by
 *   exactly what it paid there.
 * - The transaction's `net_amount` becomes the sum of its allocations, so the
 *   two always agree; it is `refunded` when nothing is left.
 * - Nothing left also reverses the interest a late entry took off for this
 *   payment (interest-back.ts); a part reversed works it again on what the
 *   payment still holds (4.6).
 * - `clientKey` is a UUID the reverse dialog made when it opened. A replay of
 *   the same key (a double click, a retry) books nothing and answers with the
 *   first reversal; it only finishes one that stopped part way. The rows are
 *   keyed by the reversal's place among this payment's reversals
 *   (`offline:<tx>:n<k>`), so two reversals planned from the same rows, with
 *   the same key or not, collide on `payment_allocations.dedupe_key`: the
 *   second answers as the first (same key) or is refused with 409.
 * - A payment recorded before allocations existed is backfilled first
 *   (completeBooking), then reversed like any other.
 *
 * A payment nobody has named yet (4.8) reverses too, whole only: it has no
 * lines, so the row alone becomes `refunded` with `net_amount` 0. It stays
 * `unidentified`, leaves "Needs a name" (which reads succeeded rows) and keeps
 * the reason in its metadata.
 *
 * Offline payments only: a Stripe payment (a charge id, a card or bank method,
 * no offline reference) is refunded in Stripe and reaches the books through the
 * webhook, never here.
 *
 * Who: an admin only (Decided 4; billing-access.ts `canReverse`), decided
 * before the level check (`payments`: a community at Records reads 404).
 *
 * Before the schema (RECEIVABLES_FIELDS=0) the transaction's method,
 * reference and day received are not read (they are in its notes); the
 * ledger entry says "Payment" for the method.
 */

import { readItems, updateItem } from "@directus/sdk";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { buildPaymentRefundedEntry, type OfflineReversalReason } from "#core/shared/ledger/entries";
import {
  ReversalConflictError,
  STORED_ALLOC_FIELDS,
  allocationDate,
  completeBooking,
  allocationsByFund,
  asLine,
  receivablesFieldsOn,
  reversePicked,
  reverseTransaction,
  type StoredRow,
} from "#core/server/utils/allocations";
import { receivablesAccessFrom } from "#core/server/utils/billing-access";
import { returnInterestTakenBack, takeBackInterest } from "#core/server/utils/interest-back";
import { asApplyOrder } from "#core/shared/funds/allocate";
import { paymentKindOf, readBatchWithOwners, refuseMirroredPayment, refuseNotOurs } from "#core/server/utils/quickbooks";
import { orgMembersSpec, seatsOfMembers } from "#core/server/utils/money-approvals";
import type { AllocLine, AllocPick } from "#core/shared/funds/allocate";
import { cents, fromCents } from "#core/shared/money/charge-corrections";
import { isClientKey, isOfflinePayment, methodOf } from "#core/shared/receivables/record";
import { isUnidentified } from "#core/shared/money/unidentified";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

const REASONS: readonly OfflineReversalReason[] = ["returned", "refund", "entered_in_error"];

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

const bad = (statusMessage: string) => createError({ statusCode: 400, statusMessage });
const conflict = (statusMessage: string) => createError({ statusCode: 409, statusMessage });

/** Dollars in cents: positive, at most two decimals; else null. */
function dollarsToCents(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\s*\d+(\.\d{1,2})?\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const c = Math.round(n * 100);
  return Math.abs(c - n * 100) < 1e-6 ? c : null;
}

const sumCents = (rows: StoredRow[]) => rows.reduce((s, r) => s + cents(r.amount), 0);

function metadataOf(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) ?? {};
    } catch {
      return {};
    }
  }
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
}

/** A Stripe payment: never reversed here. */
function isStripePayment(tx: any): boolean {
  if (tx.stripe_charge_id || tx.stripe_payment_method || tx.last4) return true;
  if (tx.method === "online") return true;
  return !isOfflinePayment(tx);
}

/** "March dues" from "Offline payment — March dues"; null for a credit-only payment. */
function chargesOf(description: unknown): string | null {
  const d = String(description ?? "").replace(/^Offline payment\s*[—-]\s*/, "").trim();
  return d && d !== "credit" ? d : null;
}

/** What came off charges, per fund, and what came off held credit: positive dollars, for the answer and the ledger. */
function shapeOf(lines: AllocLine[]) {
  const back = lines.map((l) => ({ ...l, amountCents: -l.amountCents }));
  return {
    allocations: allocationsByFund(back),
    credit: fromCents(back.filter((l) => !l.chargeId).reduce((s, l) => s + l.amountCents, 0)),
  };
}

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = (await readBody(event)) ?? {};
  const transactionId = String(getRouterParam(event, "id") ?? "").trim();
  const orgId = String(body.orgId ?? "").trim();
  if (!orgId) throw bad("orgId is required");
  const fieldsOn = receivablesFieldsOn();

  // One batch: the memberships (who may reverse), the community, the payment
  // and its allocations, all through the org filter. Nothing is used until the
  // gate passes.
  const specs: Record<string, any> = {
    members: orgMembersSpec(orgId),
    org: { collection: "hoa_organizations", fields: ["id", "name", "allocation_order"], filter: { id: { _eq: orgId } }, limit: 1 },
  };
  if (transactionId) {
    specs.tx = {
      collection: "payment_transactions",
      fields: [
        "id", "member", "amount", "currency", "status", "description", "net_amount",
        "stripe_payment_intent_id", "stripe_charge_id", "stripe_payment_method", "last4",
        ...(fieldsOn ? ["method", "reference", "received_on", "unidentified", "metadata"] : []),
      ],
      filter: { id: { _eq: transactionId }, organization: { _eq: orgId } },
      limit: 1,
    };
    specs.rows = {
      collection: "payment_allocations",
      fields: STORED_ALLOC_FIELDS,
      filter: { transaction: { _eq: transactionId }, organization: { _eq: orgId } },
      limit: -1,
    };
  }
  const { read, owners, link } = await readBatchWithOwners(readItemsBatch, specs, orgId);

  const access = await receivablesAccessFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  if (!access.canReverse) throw createError({ statusCode: 403, message: "Only an admin can reverse a payment" });
  await requireModule(event, orgId, "payments");
  // By the payment (spec-quickbooks-push.md §6); a copy of a QuickBooks payment never.
  const payKind = paymentKindOf(read.tx?.[0]);
  refuseNotOurs(owners[payKind], payKind);
  refuseMirroredPayment(read.tx?.[0], link);

  const tx = read.tx?.[0];
  if (!transactionId || !tx) throw createError({ statusCode: 404, statusMessage: "No such payment in this community." });
  if (isStripePayment(tx)) {
    throw conflict("This payment was made online. Refund it in Stripe; the books follow on their own.");
  }

  // ── What was entered ──────────────────────────────────────────────────────
  const clientKey = isClientKey(body.clientKey) ? String(body.clientKey).toLowerCase() : null;
  if (!clientKey) throw bad("clientKey must be a UUID");
  const refundCents = dollarsToCents(body.amount);
  if (refundCents == null) throw bad("Enter an amount more than zero, with at most two decimals.");
  const reason = REASONS.includes(body.reason) ? (body.reason as OfflineReversalReason) : null;
  if (!reason) throw bad("Pick why the payment is being reversed.");
  const rawLines = body.lines;
  if (rawLines != null && !Array.isArray(rawLines)) throw bad("lines must be a list");
  let picks: AllocPick[] | undefined;
  if (Array.isArray(rawLines)) {
    picks = [];
    for (const l of rawLines as any[]) {
      const pc = dollarsToCents(l?.amount);
      if (!l?.chargeId || pc == null) throw bad("Each line needs a charge and an amount more than zero.");
      picks.push({ chargeId: String(l.chargeId), cents: pc });
    }
  }

  const directus = getTypedDirectus();
  let rows = (read.rows ?? []) as StoredRow[];

  // Money nobody has named holds no lines (books rule 16): it goes back whole,
  // on the row itself, without being named first (4.9c).
  if (isUnidentified(tx)) {
    if (rows.length) throw conflict("This payment is being assigned. Reopen it and reverse it from its household.");
    if (picks) throw bad("A payment nobody has named paid no charges.");
    const metadata = metadataOf(tx.metadata);
    const replay = tx.status === "refunded" && metadata.reversal_key === clientKey;
    if (!replay && tx.status !== "succeeded") throw conflict("This payment has already been reversed in full.");
    const amountCents = cents(tx.amount);
    if (refundCents !== amountCents) {
      throw conflict(`A payment nobody has named is reversed in full: ${fromCents(amountCents).toFixed(2)}.`);
    }
    const answer = {
      reversed: true,
      transactionId,
      amount: fromCents(refundCents),
      reason,
      allocations: [] as Array<{ fund: string; amount: number }>,
      credit: 0,
      net: 0,
      status: "refunded",
    };
    if (replay) return { ...answer, replayed: true, recorded: null, recordError: null, summary: null };

    await directus.request(
      updateItem("payment_transactions" as never, transactionId, {
        status: "refunded",
        net_amount: 0,
        metadata: { ...metadata, reversal_key: clientKey, reversed_reason: reason },
      } as any),
    );
    const actor = await ledgerActorFor(orgId, (session.user ?? {}) as any);
    const built = buildPaymentRefundedEntry({
      organizationId: orgId,
      organizationName: read.org?.[0]?.name ?? null,
      payment: {
        transactionId,
        memberId: null,
        memberName: "someone not named yet",
        amount: fromCents(refundCents),
        currency: tx.currency || "usd",
        description: null,
        method: methodOf(tx),
        reference: tx.reference ?? null,
        receivedOn: tx.received_on ?? null,
      },
      fullyRefunded: true,
      source: "manual",
      reason,
      actor,
      occurredAt: new Date().toISOString(),
    });
    // The summary names nobody in words; the payload names nobody at all.
    const entry = built ? { ...built, payload: { ...built.payload, member_name: null, unidentified: true } } : null;
    let recorded = false;
    let recordError: string | null = null;
    if (entry) {
      try {
        await writeAuditEntry(entry);
        recorded = true;
      } catch (e: any) {
        console.error("[payments/reverse] audit write failed:", e);
        recordError = e?.message || "The reversal was saved but could not be recorded in the ledger.";
      }
    }
    await postLedgerSafely(orgId);
    return { ...answer, replayed: false, recorded, recordError, summary: entry?.summary ?? null };
  }

  // A payment booked before allocations existed (or one whose booking stopped
  // part way) is completed first, so it can be reversed like any other
  // (review findings 1, 2 and 6).
  if (tx.status === "succeeded" && !rows.some((r) => r.kind === "payment" || r.kind === "credit")) {
    const done = await completeBooking(directus, { orgId, transactionId });
    if (done.mode !== "none" && done.mode !== "already") {
      rows = ((await directus.request(
        readItems("payment_allocations" as never, {
          filter: { transaction: { _eq: transactionId }, organization: { _eq: orgId } },
          fields: STORED_ALLOC_FIELDS,
          limit: -1,
        } as any),
      )) ?? []) as unknown as StoredRow[];
    }
  }
  const refundRef = `offline:${transactionId}:${clientKey}`;
  // The reversal's place among this payment's reversals keys its rows: two
  // reversals planned from the same rows collide on the unique key and the
  // second is refused (review finding 5). A replay of one key keeps its ref.
  const offlinePrefix = `offline:${transactionId}:`;
  const earlier = new Set(
    rows.filter((r) => r.kind === "refund" && String(r.refund_ref ?? "").startsWith(offlinePrefix) && r.refund_ref !== refundRef).map((r) => r.refund_ref),
  );
  const dedupeRef = `${offlinePrefix}n${earlier.size}`;
  const mine = rows.filter((r) => r.kind === "refund" && r.refund_ref === refundRef);
  const replay = mine.length > 0;
  if (replay && -sumCents(mine) !== refundCents) {
    throw conflict("That reversal key was already used for a different amount. Reopen the form and try again.");
  }

  const heldCents = sumCents(rows);
  if (!replay) {
    if (!rows.length) throw conflict("This payment has no lines to reverse.");
    if (tx.status !== "succeeded" || heldCents <= 0) throw conflict("This payment has already been reversed in full.");
    if (refundCents > heldCents) throw conflict(`Only ${fromCents(heldCents).toFixed(2)} of this payment is left to reverse.`);
    if (picks) {
      const check = reversePicked(refundCents, picks, rows.map(asLine));
      if (check.errors.length) throw bad(check.errors[0]!);
    }
  }

  const memberId = idOf(tx.member);

  // ── The reversal ──────────────────────────────────────────────────────────
  // A replay passes the rows through: reverseTransaction finds this key's rows
  // and moves only the charges that do not show them yet (none, unless the
  // first run stopped part way).
  let reversed: Awaited<ReturnType<typeof reverseTransaction>>;
  try {
    reversed = await reverseTransaction(directus, {
      orgId,
      transactionId,
      memberId,
      date: allocationDate(),
      refundCents,
      refundRef,
      dedupeRef,
      rows,
      ...(picks && !replay ? { picks } : {}),
    });
  } catch (e) {
    if (e instanceof ReversalConflictError) {
      throw conflict("Another reversal of this payment was saved a moment ago. Reopen the payment and check what is left to reverse.");
    }
    throw e;
  }
  const { lines, paidChargeIds, concurrent } = reversed;
  for (const id of paidChargeIds) await closeWaiversOfPaidCharge(orgId, id);

  // The net is the sum of the allocations, refunds included. A replay whose
  // first run already wrote it (or a racing request that is writing it) stops
  // here with the first answer.
  const netCents = replay
    ? heldCents
    : concurrent
      ? null
      : heldCents + lines.reduce((s, l) => s + l.amountCents, 0);
  const netWritten = tx.net_amount != null && tx.net_amount !== "" && cents(tx.net_amount) === netCents;
  const status = netCents != null && netCents <= 0 ? "refunded" : "succeeded";
  const answer = {
    reversed: true,
    transactionId,
    amount: fromCents(refundCents),
    reason,
    // A replay answers with this key's rows, not the (usually empty) charges it finished moving.
    ...shapeOf(replay ? mine.map(asLine) : lines),
    net: netCents == null ? null : fromCents(netCents),
    status: netCents == null ? tx.status : status,
  };
  // A payment reversed in full gives back nothing for late entry either.
  if (netCents != null && status === "refunded" && memberId) {
    await returnInterestTakenBack({ orgId, transactionId, memberId, date: allocationDate() });
  } else if (netCents != null && memberId && fieldsOn && tx.received_on) {
    // A part reversed: the payment held less from the day received, so less interest comes back.
    await takeBackInterest({
      orgId, transactionId, memberId,
      receivedOn: String(tx.received_on).slice(0, 10),
      order: asApplyOrder(read.org?.[0]?.allocation_order),
      recordedBy: String((session.user as { id?: unknown } | undefined)?.id ?? "") || null,
      afterReversal: dedupeRef.slice(offlinePrefix.length),
    });
  }
  if (concurrent || (replay && netWritten)) {
    return { ...answer, replayed: true, recorded: null, recordError: null, summary: null };
  }

  await directus.request(
    updateItem("payment_transactions" as never, transactionId, { net_amount: fromCents(netCents!), status } as any),
  );

  // ── The record ────────────────────────────────────────────────────────────
  const user: any = session.user ?? {};
  const actor = await ledgerActorFor(orgId, user);
  const member = (read.members ?? []).find((m) => String(m.id) === memberId);
  const memberName = member ? [member.first_name, member.last_name].filter(Boolean).join(" ").trim() || null : null;
  const entry = buildPaymentRefundedEntry({
    organizationId: orgId,
    organizationName: read.org?.[0]?.name ?? null,
    payment: {
      transactionId,
      memberId,
      memberName,
      amount: fromCents(refundCents),
      currency: tx.currency || "usd",
      description: chargesOf(tx.description),
      method: methodOf(tx),
      reference: fieldsOn ? (tx.reference ?? null) : null,
      receivedOn: fieldsOn ? (tx.received_on ?? null) : null,
    },
    fullyRefunded: netCents! <= 0,
    source: "manual",
    reason,
    actor,
    occurredAt: new Date().toISOString(),
  });
  const logged = entry ? { ...entry, payload: { ...entry.payload, ...shapeOf(replay ? mine.map(asLine) : lines) } } : null;

  let recorded = false;
  let recordError: string | null = null;
  if (logged) {
    try {
      await writeAuditEntry(logged);
      recorded = true;
    } catch (e: any) {
      console.error("[payments/reverse] audit write failed:", e);
      recordError = e?.message || "The reversal was saved but could not be recorded in the ledger.";
    }
  }

  await postLedgerSafely(orgId);
  return { ...answer, replayed: replay, recorded, recordError, summary: entry?.summary ?? null };
});
