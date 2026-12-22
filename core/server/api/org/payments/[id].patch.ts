/**
 * PATCH /api/org/payments/[id]
 *
 * Correct the paperwork on a recorded offline payment (docs/spec-receivables.md
 * §4, Decided 10): its `reference` (check or confirmation number), its
 * `notes`, and which open deposit it sits in (`depositId`, or null for none).
 * Amount, method, date received and lines never change here: reverse the
 * payment and record it again, so allocations stay append-only.
 *
 * Body `{ orgId, reference?, notes?, depositId? }`; a key left out is left as
 * it is.
 *
 * - Offline payments only: a Stripe payment is never touched.
 * - A payment moves only between open deposits: not out of a closed one (its
 *   slip already went to the bank) and not into one.
 *
 * Who: an admin, any board seat (`money:enter`) and a manager with `billing`
 * (Decided 3, canRecord), decided before the level check.
 *
 * Before the schema (RECEIVABLES_FIELDS unset): the transaction has no
 * `reference` or `deposit`, so changing either is refused; `notes` can change,
 * and the line the record route wrote there ("Check 1042, received … Recorded
 * by …") is kept above the new text.
 */

import { updateItem } from "@directus/sdk";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { paymentKindOf, readBatchWithOwners, refuseMirroredPayment, refuseNotOurs } from "#core/server/utils/quickbooks";
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";
import { orgMembersSpec, seatsOfMembers } from "#core/server/utils/money-approvals";
import { REFERENCE_MAX, isOfflinePayment } from "#core/shared/receivables/record";
import { canAddToDeposit } from "#core/shared/receivables/deposits";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

const NOTES_MAX = 1000;
/** What the record route writes as the first line of `notes` before the schema. */
const RECORDED_LINE = /^.+, received \d{4}-\d{2}-\d{2}\. Recorded by .+\.$/;
/** Fields that change only by reversing and recording again. */
const FIXED = ["amount", "method", "receivedOn", "received_on", "lines", "memberId", "member", "date", "status"];

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

const bad = (statusMessage: string) => createError({ statusCode: 400, statusMessage });
const conflict = (statusMessage: string) => createError({ statusCode: 409, statusMessage });

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event)) ?? {};
  const transactionId = String(getRouterParam(event, "id") ?? "").trim();
  const orgId = String(body.orgId ?? "").trim();
  if (!orgId) throw bad("orgId is required");
  const fieldsOn = receivablesFieldsOn();
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;

  // One batch: memberships, the payment, and the community's open deposits
  // (the one it sits in and the one it moves to must both be among them).
  const specs: Record<string, any> = { members: orgMembersSpec(orgId) };
  if (transactionId) {
    specs.tx = {
      collection: "payment_transactions",
      fields: [
        "id", "status", "notes", "stripe_payment_intent_id", "stripe_charge_id", "stripe_payment_method", "last4",
        ...(fieldsOn ? ["method", "reference", "deposit"] : []),
      ],
      filter: { id: { _eq: transactionId }, organization: { _eq: orgId } },
      limit: 1,
    };
  }
  if (fieldsOn && has("depositId")) {
    specs.open = {
      collection: "payment_deposits",
      fields: ["id", "status"],
      filter: { organization: { _eq: orgId }, status: { _eq: "open" } },
      limit: -1,
    };
  }
  const { read, owners, link } = await readBatchWithOwners(readItemsBatch, specs, orgId);

  await requireReceivablesRecordFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  await requireModule(event, orgId, "payments");
  // By the payment (spec-quickbooks-push.md §6); a copy of a QuickBooks payment never.
  const payKind = paymentKindOf(read.tx?.[0]);
  refuseNotOurs(owners[payKind], payKind);
  refuseMirroredPayment(read.tx?.[0], link);

  const tx = read.tx?.[0];
  if (!transactionId || !tx) throw createError({ statusCode: 404, statusMessage: "No such payment in this community." });
  if (tx.stripe_charge_id || tx.stripe_payment_method || tx.last4 || tx.method === "online" || !isOfflinePayment(tx)) {
    throw conflict("This payment was made online and can't be edited here.");
  }

  if (FIXED.some(has)) {
    throw bad("The amount, method, date and lines of a payment can't change. Reverse it and record it again.");
  }
  if (!has("reference") && !has("notes") && !has("depositId")) throw bad("Nothing to change.");

  const patch: Record<string, unknown> = {};

  if (has("reference")) {
    if (!fieldsOn) throw conflict("The reference can't be changed in this community yet. Add it to the notes instead.");
    if (body.reference !== null && typeof body.reference !== "string") throw bad("The reference must be text.");
    const reference = typeof body.reference === "string" ? body.reference.trim() || null : null;
    if (reference && reference.length > REFERENCE_MAX) throw bad(`Keep the reference to ${REFERENCE_MAX} characters.`);
    patch.reference = reference;
  }

  if (has("notes")) {
    if (body.notes !== null && typeof body.notes !== "string") throw bad("notes must be text");
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, NOTES_MAX) || null : null;
    if (fieldsOn) {
      patch.notes = notes;
    } else {
      // Keep how and when it was received, which has nowhere else to live yet.
      const first = String(tx.notes ?? "").split("\n")[0] ?? "";
      patch.notes = RECORDED_LINE.test(first) ? [first, notes].filter(Boolean).join("\n") : notes;
    }
  }

  if (has("depositId")) {
    if (!fieldsOn) throw conflict("Deposits are not set up in this community yet.");
    const target = body.depositId === null || body.depositId === "" ? null : String(body.depositId);
    const current = idOf(tx.deposit);
    if (target !== current) {
      const open = new Map((read.open ?? []).map((d) => [String(d.id), d]));
      if (current && !canAddToDeposit(open.get(current))) {
        throw conflict("This payment is in a deposit that is already closed, so it can't move.");
      }
      if (target && !canAddToDeposit(open.get(target))) {
        throw conflict("That deposit is closed or is not this community's. Pick an open one.");
      }
      patch.deposit = target;
    }
  }

  if (Object.keys(patch).length) {
    await getTypedDirectus().request(updateItem("payment_transactions" as never, transactionId, patch as any));
    await postLedgerSafely(orgId);
  }

  return {
    updated: Object.keys(patch).length > 0,
    transactionId,
    ...("reference" in patch ? { reference: patch.reference } : {}),
    ...("notes" in patch ? { notes: patch.notes } : {}),
    ...("deposit" in patch ? { deposit: patch.deposit } : {}),
  };
});
