/**
 * GET /api/org/money/unit-rates?orgId=&unitId= — one home's monthly dues for
 * its unit record (docs/spec-payments-desk.md §4.4): read by admins and every
 * board seat (money:read), and whether the caller may change it (money:bill,
 * not while QuickBooks leads), with the row's `date_updated` for the save check.
 */
import { capabilitiesFor } from "#core/shared/permissions";
import { readBatchWithLead } from "#core/server/utils/quickbooks";
import { orgHatsFrom } from "#core/server/utils/money-access";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  const unitId = String(getQuery(event).unitId ?? "");
  if (!orgId || !unitId) throw createError({ statusCode: 400, message: "orgId and unitId are required" });
  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      members: orgMembersSpec(orgId),
      units: { collection: "hoa_units", filter: { id: { _eq: unitId }, organization: { _eq: orgId } }, fields: ["id", "dues_rate", "date_updated"], limit: 1 },
    },
    orgId
  );
  const seats = seatsOfMembers(read.members, orgId);
  await requireMoneyReadFrom(event, read.members, seats);
  await requireModule(event, orgId, "payments");
  const unit = (read.units as any[])[0];
  if (!unit) throw createError({ statusCode: 404, message: "That home isn't in this community." });
  const hats = await orgHatsFrom(event, read.members, seats);
  return {
    dues_rate: unit.dues_rate == null || unit.dues_rate === "" ? null : Number(unit.dues_rate),
    /** For the save-time check: the home's row stamp. */
    date_updated: unit.date_updated ?? null,
    canEdit: !lead && (hats.isAdmin || capabilitiesFor(hats.offices).includes("money:bill")),
  };
});
