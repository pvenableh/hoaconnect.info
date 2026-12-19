/**
 * GET /api/org/members/:id/record?orgId= — one member as their record shows it
 * on a phone (docs/plan-ux-rollout.md W8.3, 2.9 "Records"): who they are and
 * how to reach them, their units, what they owe, their open requests and their
 * board terms. Admin of that community only (the Members page's gate); admins
 * hold `money:read`, so the balance is always theirs to see here.
 *
 * Reads (Directus serves requests in turn, ~40 ms each): ONE request carrying
 * the member, their board terms, their open charges and the caller's access
 * snapshot (the gate answers from it), then ONE for their open requests, which
 * needs the member's login and units from the first (requests name a login
 * and a unit, not a member). Only when the record is opened.
 */
import { readItemsBatchRest } from "#core/server/utils/directus-graphql";
import { readBeforeGate, requireOrgId } from "#core/server/utils/area-reads";
import { RESIDENCY_LABEL_FIELDS, residencyLabel } from "#core/shared/members/residency";
import { OPEN_CHARGE_STATUSES } from "#core/shared/money/member-balance";
import { memberRecordFrom } from "#core/shared/members/record";

export default defineEventHandler(async (event) => {
  const orgId = requireOrgId(getQuery(event).orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });

  const read = await readBeforeGate(event, orgId, {
    member: {
      collection: "hoa_members",
      filter: { id: { _eq: id }, organization: { _eq: orgId } },
      fields: [
        "id", "first_name", "last_name", "email", "phone", "company", "status", "member_type", "role", "user", "date_updated",
        "units.id", "units.is_primary_unit", "units.end_date", "units.unit_id.id", "units.unit_id.unit_number",
        ...RESIDENCY_LABEL_FIELDS,
      ],
      limit: 1,
    },
    terms: {
      collection: "hoa_board_members",
      filter: { hoa_member: { _eq: id } },
      fields: ["id", "title", "term_start", "term_end", "status", "end_reason", "message", "holder_name", "hoa_member.id", "hoa_member.first_name", "hoa_member.last_name"],
      sort: ["-term_start"],
      limit: -1,
    },
    charges: {
      collection: "payment_requests",
      filter: { organization: { _eq: orgId }, member: { _eq: id }, status: { _in: [...OPEN_CHARGE_STATUSES] } },
      fields: ["member", "status", "source", "amount", "amount_paid", "amount_remaining"],
      limit: -1,
    },
    // The credit this member holds: allocation rows on no charge.
    credit: {
      collection: "payment_allocations",
      filter: { organization: { _eq: orgId }, member: { _eq: id }, payment_request: { _null: true } },
      fields: ["member", "payment_request", "kind", "amount", "refund_ref"],
      limit: -1,
    },
    // QuickBooks leads? The flag syncQuickbooksLeadFlag keeps equal to accountingLead, in the same batch.
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "quickbooks_leads"], limit: 1 },
  });
  await requireAdminAccess(event, orgId);
  const rows = await read.rows();
  const member = (rows.member ?? [])[0];
  if (!member) throw createError({ statusCode: 404, message: "Member not found" });

  const userId = typeof member.user === "string" ? member.user : (member.user?.id ?? null);
  const unitIds = ((member.units ?? []) as any[]).map((l) => l?.unit_id?.id).filter(Boolean);
  const or = [...(userId ? [{ submitted_by: { _eq: userId } }] : []), ...(unitIds.length ? [{ unit: { _in: unitIds } }] : [])];
  const requests = or.length
    ? ((
        await readItemsBatchRest({
          requests: {
            collection: "hoa_requests",
            filter: { organization: { _eq: orgId }, status: { _nin: ["resolved", "closed"] }, _or: or },
            fields: ["id", "title", "type", "status", "date_created"],
            sort: ["-date_created"],
            limit: 50,
          },
        }).catch(() => ({ requests: [] }))
      ).requests ?? [])
    : [];

  const leads = (rows.org ?? [])[0]?.quickbooks_leads === true;
  return memberRecordFrom({ member, terms: rows.terms ?? [], charges: rows.charges ?? [], allocations: rows.credit ?? [], requests, leads }, residencyLabel(member));
});
