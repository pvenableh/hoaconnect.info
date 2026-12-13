/**
 * GET /api/org/units/:id/money?orgId= — what is owed on one home, by who it is
 * billed to, and the credit held on it (spec-payments-desk §17.4): the unit
 * record's "Money on this home" and the End Ownership sheet. Receivables read,
 * then the module check. `state` is the community's, for the sale's note.
 *
 * One Directus request (readItemsBatch).
 */
import { ORG_GATE_KEY } from "#core/server/utils/addons";
import { NO_HOME, refOf, unitMoney } from "#core/shared/money/unit-money";

export default defineEventHandler(async (event) => {
  const { orgId } = await receivablesOrgId(event);
  const unitId = queryId(getRouterParam(event, "id"), "id");
  if (!unitId || unitId === NO_HOME) throw createError({ statusCode: 404, message: "No such unit in this community." });

  const org = { organization: { _eq: orgId } };
  const specs = receivablesSpecs(orgId);
  const gate = specs[ORG_GATE_KEY]!;
  const read = await readItemsBatch<string>({
    ...specs,
    [ORG_GATE_KEY]: { ...gate, fields: [...(gate.fields as string[]), "state"] },
    unit: { collection: "hoa_units", fields: ["id", "unit_number"], filter: { id: { _eq: unitId }, ...org }, limit: 1 },
    charges: {
      collection: "payment_requests",
      fields: ["id", "title", "status", "member", "unit", "amount", "amount_paid", "amount_remaining", "due_date"],
      filter: { ...org, unit: { _eq: unitId }, status: { _in: [...OPEN_CHARGE_STATUSES] } },
      limit: -1,
    },
    // Every owner's links: a household's held credit can fall back to the home it answers for.
    links: {
      collection: "hoa_member_units",
      fields: ["member_id", "unit_id", "start_date", "end_date", "is_primary_unit", "member_type", "status"],
      filter: { unit_id: org },
      limit: -1,
    },
    credit: {
      collection: "payment_allocations",
      fields: ["member", "payment_request", "amount", "transaction.id", "transaction.unit"],
      filter: { ...org, payment_request: { _null: true } },
      limit: -1,
    },
  });
  await receivablesViewer(event, orgId, read);

  const unit = read.unit?.[0];
  if (!unit) throw createError({ statusCode: 404, message: "No such unit in this community." });
  const names = new Map((read.members ?? []).map((m: any) => [String(m.id), memberName(m)]));
  const answer = unitMoney(
    { id: String(unit.id), label: unit.unit_number ? `Unit ${unit.unit_number}` : "This home" },
    (read.charges ?? []) as any[],
    (read.links ?? []) as any[],
    (read.credit ?? []) as any[],
    [],
    { today: todayDay(), names: (id) => names.get(refOf(id)!) ?? "Member" },
  );
  return { ...answer, state: (read[ORG_GATE_KEY]?.[0] as { state?: string | null } | undefined)?.state ?? null };
});
