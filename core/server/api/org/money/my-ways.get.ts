/**
 * GET /api/org/money/my-ways?orgId=&payer= — the household's ways to pay and
 * open notices (docs/spec-payment-options.md §5): what the bill page reads
 * again after "I've Sent It", and what a representative reads for an owner.
 */
import { readHousehold, waysMember } from "#core/server/utils/ways-to-pay";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const who = await waysMember(event, String(query.orgId ?? ""));
  const { ways, notices } = await readHousehold(who.orgId, who.memberId, query.payer ? String(query.payer) : null);
  return { ways, notices };
});
