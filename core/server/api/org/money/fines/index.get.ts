/**
 * GET /api/org/money/fines?orgId=&requestId= — the fines made from one
 * violation request, and whether the caller may add one
 * (docs/spec-payments-desk.md §6.2). Guards: fine-access.ts → Payments.
 */
import { fineAccessFrom } from "#core/server/utils/fine-access";
import { readBatchWithLead } from "#core/server/utils/quickbooks";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "");
  const requestId = String(q.requestId || "");
  if (!orgId || !requestId) throw createError({ statusCode: 400, message: "orgId and requestId are required" });
  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      members: orgMembersSpec(orgId),
      request: { collection: "hoa_requests", filter: { id: { _eq: requestId }, organization: { _eq: orgId } }, fields: ["id", "type", "unit"], limit: 1 },
      fines: {
        collection: "payment_requests",
        filter: { organization: { _eq: orgId }, source: { _eq: "violation" }, source_id: { _eq: requestId } },
        fields: ["id", "title", "amount", "amount_remaining", "status", "due_date", "withdrawn_at", "member.first_name", "member.last_name"],
        sort: ["date_created"],
        limit: -1,
      },
    },
    orgId
  );
  const access = await fineAccessFrom(event, read.members, seatsOfMembers(read.members, orgId));
  if (!access.canRead) throw createError({ statusCode: 403, message: "Board, admin or billing access required" });
  await requireModule(event, orgId, "payments");
  const request = (read.request as any[])?.[0];
  if (!request || request.type !== "violation") throw createError({ statusCode: 404, message: "No such violation in this community." });

  return {
    canAdd: access.canAdd && !lead,
    quickbooksLeads: !!lead,
    hasHome: !!request.unit,
    fines: ((read.fines ?? []) as any[]).map((f) => ({
      id: String(f.id),
      title: String(f.title ?? "Fine"),
      amount: Number(f.amount ?? 0),
      remaining: Number(f.amount_remaining ?? 0),
      status: f.withdrawn_at ? "withdrawn" : String(f.status ?? "active"),
      dueDate: f.due_date ? String(f.due_date).slice(0, 10) : null,
      member: [f.member?.first_name, f.member?.last_name].filter(Boolean).join(" ") || "Owner",
    })),
  };
});
