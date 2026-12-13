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
 * Who: an admin, any board seat (`money:enter`) and a manager with the
 * `billing` grant (Decided 3; billing-access.ts), decided before the level
 * check (`payments`: a community at Records reads 404).
 */

import { readBatchWithLead, refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";
import { seatsOfMembers } from "#core/server/utils/money-approvals";
import { offlineReadSpecs, recordOffline } from "#core/server/utils/record-offline";
import { recordUnidentified, unidentifiedReadSpecs } from "#core/server/utils/record-unidentified";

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
    : offlineReadSpecs(orgId, { memberId, lines: body.lines, clientKey: body.clientKey, depositId });
  const { read, lead } = await readBatchWithLead(readItemsBatch, specs, orgId);

  await requireReceivablesRecordFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  await requireModule(event, orgId, "payments");
  // QuickBooks leads: the payment is recorded there (spec-quickbooks.md Q6). Decided after the gate, so nobody learns it by asking.
  if (lead) refuseWhileQuickbooksLeads();

  const input = { orgId, user: session.user, read, body };
  return unnamed ? recordUnidentified(event, input) : recordOffline(event, input);
});
