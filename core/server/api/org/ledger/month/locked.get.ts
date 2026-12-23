/**
 * GET /api/org/ledger/month/locked?orgId=
 *
 * The months no entry may be dated in (signed off, or in a closed fiscal year),
 * so a form can warn before saving with `lockNotice` (core/shared/ledger/close/lock-notice.ts):
 * "November is signed off. This will be booked on December 1 as a November correction."
 * (docs/spec-month-close.md §3.2; package C.2). Read by anyone who may read or enter
 * the community's money. Behind FUND_LEDGER=1; 404 when the community keeps no ledger.
 */
import { isUuid } from "#core/shared/uuid";
import { ledgerDirectus } from "#core/server/utils/month-close-route";
import { loadLocked } from "#core/server/utils/month-close";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  if (!isUuid(orgId)) throw createError({ statusCode: 400, message: "That community id is not valid." });
  if (!(await canReadMoney(event, orgId)) && !(await canEnterMoney(event, orgId))) throw createError({ statusCode: 403, message: "Board or admin access required" });
  const locked = await loadLocked(ledgerDirectus(), orgId);
  if (!locked) throw createError({ statusCode: 404, message: "This community does not keep its books here." });
  return { locked };
});
