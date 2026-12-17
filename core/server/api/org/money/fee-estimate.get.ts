/**
 * GET /api/org/money/fee-estimate?orgId= — what online payment fees cost the
 * association in a year, whoever pays them (docs/spec-payout-clarity.md §7.1),
 * for the budget's bank fees line and the price beside "Who pays the
 * processing fee". An admin or a money:read seat, then the payments module.
 * One Directus request (readItemsBatch). Read-only; money in cents.
 */
import { feeEstimateFrom, feeEstimateSpecs } from "#core/server/utils/fee-estimate";
import { orgGateSpecs, rememberOrgGate } from "#core/server/utils/addons";
import { localIsoDate } from "#core/shared/org-timezone";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) await requireMoneyRead(event); // 401, then 400
  await requireUserSession(event);
  const today = localIsoDate("UTC", new Date());
  const read = (await readItemsBatch({
    members: orgMembersSpec(orgId),
    ...orgGateSpecs(orgId),
    ...feeEstimateSpecs(orgId, today),
  } as any)) as Record<string, any[]>;
  const members = read.members ?? [];
  await requireMoneyReadFrom(event, members, seatsOfMembers(members, orgId));
  rememberOrgGate(event, orgId, read);
  await requireModule(event, orgId, "payments");
  const { estimate, fee } = feeEstimateFrom(read, today);
  return { ...estimate, payer: fee.payer };
});
