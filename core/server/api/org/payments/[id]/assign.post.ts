/**
 * POST /api/org/payments/:id/assign — name who a payment is from
 * (docs/spec-payments-desk.md §18.1, D-39). Body `{ orgId, memberId, unit?,
 * lines?, clientKey }`. The amount, day and method are the payment's; the lines
 * default to the community's apply order and are dated the day it was received
 * (core/server/utils/record-unidentified.ts `assignPayment`). 409 once it has a
 * name.
 *
 * Who: as recording one (admin, a board seat with `money:enter`, a manager with
 * `billing`), then the payments module, then the QuickBooks lock.
 */
import { requireModule } from "#core/server/utils/addons";
import { readBatchWithOwners, refuseNotOurs } from "#core/server/utils/quickbooks";
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";
import { seatsOfMembers } from "#core/server/utils/money-approvals";
import { assignPayment, assignReadSpecs } from "#core/server/utils/record-unidentified";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = (await readBody(event)) ?? {};
  const orgId = String(body.orgId ?? "").trim();
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId is required" });
  const transactionId = String(getRouterParam(event, "id") ?? "").trim();
  if (!transactionId) throw createError({ statusCode: 404, statusMessage: "No such payment in this community." });
  const memberId = String(body.memberId ?? "").trim();

  // One batch, nothing used until the gate passes.
  const { read, owners } = await readBatchWithOwners(readItemsBatch, assignReadSpecs(orgId, { transactionId, memberId, lines: body.lines }), orgId);
  await requireReceivablesRecordFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  await requireModule(event, orgId, "payments");
  refuseNotOurs(owners.offline_payment, "offline_payment");

  const out = await assignPayment(event, { orgId, transactionId, user: session.user, read, body });
  await postLedgerSafely(orgId);
  return out;
});
