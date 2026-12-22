/**
 * POST /api/org/payments/record
 *
 * Record a payment that arrived outside the app — a check, a bank transfer,
 * cash at a meeting — and put it in the community's permanent record
 * (docs/spec-receivables.md §4, build step 5).
 *
 * Body `{ orgId, memberId, amount, method, reference?, receivedOn, lines?,
 * depositId?, clientKey, notes?, unit? }`, amounts in dollars. The booking and
 * its rules are `core/server/utils/record-offline.ts`, shared with a bank row's
 * Record as Payment.
 *
 * With `unidentified: true` and no `memberId`, it is money nobody can name yet
 * (spec-payments-desk §18.1): recorded with no household and no lines
 * (`core/server/utils/record-unidentified.ts`), and assigned later.
 *
 * `noticeId?` names the "I've sent it" notice this payment answers
 * (docs/spec-payment-options.md §5, `core/server/utils/record-notice.ts`):
 * another household's is a 400 before anything is booked; after booking it is
 * matched, and one already handled leaves the payment standing with
 * `noticeMatched: false`. Without it, exactly one open notice that fits is
 * matched by the server.
 *
 * Who: an admin, any board seat (`money:enter`) and a manager with the
 * `billing` grant (Decided 3; billing-access.ts), decided before the level
 * check (`payments`: a community at Records reads 404).
 */

import { readBatchWithOwners, refuseNotOurs } from "#core/server/utils/quickbooks";
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";
import { seatsOfMembers } from "#core/server/utils/money-approvals";
import { offlineReadSpecs, recordOffline } from "#core/server/utils/record-offline";
import { recordUnidentified, unidentifiedReadSpecs } from "#core/server/utils/record-unidentified";
import { bookedCents, checkPickedNotice, noticeReadSpecs, settleNotice } from "#core/server/utils/record-notice";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = (await readBody(event)) ?? {};

  const orgId = String(body.orgId ?? "").trim();
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId is required" });
  if (body.lines != null && !Array.isArray(body.lines)) throw createError({ statusCode: 400, statusMessage: "lines must be a list" });
  const memberId = String(body.memberId ?? "").trim();
  const depositId = body.depositId == null || body.depositId === "" ? null : String(body.depositId);

  // One batch: the memberships (who may record), the community, the member's
  // charges (open ones, and any picked by id), a payment already booked under
  // this key, and the deposit. Nothing is used until the gate passes.
  const unnamed = body.unidentified === true;
  const specs = unnamed
    ? unidentifiedReadSpecs(orgId, { clientKey: body.clientKey, depositId })
    : { ...offlineReadSpecs(orgId, { memberId, lines: body.lines, clientKey: body.clientKey, depositId }), ...noticeReadSpecs(orgId, { memberId, noticeId: body.noticeId }) };
  const { read, owners } = await readBatchWithOwners(readItemsBatch, specs, orgId);

  await requireReceivablesRecordFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  await requireModule(event, orgId, "payments");
  // QuickBooks leads: the payment is recorded there (spec-quickbooks.md Q6). Decided after the gate, so nobody learns it by asking.
  refuseNotOurs(owners.offline_payment, "offline_payment");

  const input = { orgId, user: session.user, read, body };
  if (unnamed) {
    const out = await recordUnidentified(event, input);
    await postLedgerSafely(orgId);
    return out;
  }
  checkPickedNotice(read, { memberId, noticeId: body.noticeId });
  const answer = await recordOffline(event, input);
  const notice = await settleNotice(read, {
    memberId, noticeId: body.noticeId, transactionId: answer.transactionId, cents: bookedCents(body.amount),
    day: String(body.receivedOn ?? "").slice(0, 10), userId: String((session.user as { id?: unknown } | null)?.id ?? "") || null,
  });
  await postLedgerSafely(orgId);
  return { ...answer, ...notice };
});
