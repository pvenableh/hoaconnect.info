/**
 * GET /api/org/money/pay-links/household?orgId=&memberId= — the desk's "Pay
 * link" row for one home (docs/spec-pay-link.md §6.3): `{ state, words,
 * units }`, `units` being the unit labels the home's link covers (Turn Off
 * names them all).
 * The same people as copy and revoke: admin, a board seat that enters money,
 * or a manager with `billing`. One read; never the link or its code.
 */
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";
import { payLinkStatus } from "#core/shared/billing/pay-link-status";
import { schemaMissing } from "#core/server/utils/quickbooks";
import { linkUnits, memberUnitsSpec } from "#core/shared/billing/pay-link-units";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "");
  const memberId = queryId(q.memberId, "memberId");
  if (!orgId || !memberId) throw createError({ statusCode: 400, message: "orgId and memberId are required" });

  const specs = {
    members: orgMembersSpec(orgId),
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "modules"], limit: 1 },
    links: {
      collection: "pay_links",
      filter: { _and: [{ organization: { _eq: orgId } }, { member: { _eq: memberId } }] },
      fields: ["id", "date_created", "expires_at", "revoked_at", "opened_count", "paid_count"],
      sort: ["-expires_at"],
      limit: 20,
    },
    memberUnits: memberUnitsSpec(memberId),
  };
  let read: Record<string, any[]>;
  try {
    read = await readItemsBatch(specs);
  } catch (e) {
    if (!schemaMissing(e)) throw e;
    const { links: _links, ...rest } = specs;
    read = { ...(await readItemsBatch(rest)), links: [] };
  }
  const members = read.members ?? [];
  await requireReceivablesRecordFrom(event, members, seatsOfMembers(members, orgId));
  await requireModule(event, orgId, "payments");
  if (!members.some((m) => String(m.id) === memberId)) throw createError({ statusCode: 404, message: "That home isn't in this community." });

  const now = new Date();
  return { ...payLinkStatus((read.links ?? []) as any[], (read.org ?? [])[0]?.modules, now), units: linkUnits((read.memberUnits ?? []) as any[], now).map((u) => u.label) };
});
