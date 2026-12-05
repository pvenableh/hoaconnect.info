/**
 * GET /api/org/receivables/open?orgId=&memberId= | &unitId= — one household's
 * (or one unit's) open charges, the credit it holds, the community's apply
 * order and the members on the unit, for the Record payment sheet
 * (docs/spec-receivables.md §4). Receivables read: an admin, a board seat
 * (money:read) or a manager with `billing`; then the module check.
 *
 * One Directus request (readItemsBatch): the memberships, funds and
 * organization row every receivables read carries, the open charges, the
 * held-credit rows, and for a unit its members. Each charge names its fund
 * (a null fund reads as Operating), its unit, and `remainingCents`.
 */
import { unappliedCredit } from "#core/shared/funds/balances";
import { ORG_GATE_KEY } from "#core/server/utils/addons";
import { asApplyOrder, toAllocCharge } from "#core/server/utils/allocations";

export default defineEventHandler(async (event) => {
  const { orgId } = await receivablesOrgId(event);
  const q = getQuery(event);
  const memberId = queryId(q.memberId, "memberId");
  const unitId = queryId(q.unitId, "unitId");
  if (!memberId === !unitId) throw createError({ statusCode: 400, message: "Pass memberId or unitId." });

  const org = { organization: { _eq: orgId } };
  const read = await readItemsBatch<string>({
    ...receivablesSpecs(orgId),
    charges: {
      collection: "payment_requests",
      fields: CHARGE_FIELDS,
      filter: { ...org, status: { _in: [...OPEN_CHARGE_STATUSES] }, ...(memberId ? { member: { _eq: memberId } } : { unit: { _eq: unitId } }) },
      sort: ["due_date", "date_created"],
      limit: 1000,
    },
    credit: {
      collection: "payment_allocations",
      fields: ["member", "payment_request", "amount"],
      filter: { ...org, payment_request: { _null: true }, ...(memberId ? { member: { _eq: memberId } } : { member: { units: { unit_id: { _eq: unitId } } } }) },
      limit: -1,
    },
    ...(unitId
      ? {
          unit: { collection: "hoa_units", fields: ["id", "unit_number"], filter: { id: { _eq: unitId }, ...org }, limit: 1 },
          unitMembers: {
            collection: "hoa_member_units",
            fields: ["member_id.id", "member_id.first_name", "member_id.last_name", "member_id.status"],
            filter: { unit_id: { _eq: unitId }, member_id: { organization: { _eq: orgId } } },
            limit: -1,
          },
        }
      : {}),
  });
  await receivablesViewer(event, orgId, read);

  const people = new Map<string, string>();
  let unit: { id: string; unitNumber: string | null } | null = null;
  if (memberId) {
    const m = (read.members ?? []).find((x: any) => String(x.id) === memberId);
    if (!m) throw createError({ statusCode: 404, message: "No such member in this community." });
    people.set(memberId, memberName(m));
  } else {
    const u = read.unit?.[0];
    if (!u) throw createError({ statusCode: 404, message: "No such unit in this community." });
    unit = { id: String(u.id), unitNumber: u.unit_number ?? null };
    for (const r of read.unitMembers ?? []) {
      const m = r.member_id;
      if (m?.id && m.status !== "archived") people.set(String(m.id), memberName(m));
    }
  }

  const funds = fundContext(read.funds ?? []);
  const charges = (read.charges as any[])
    .map((c) => ({ c, alloc: toAllocCharge({ ...c, fund: c.fund?.id ?? null }) }))
    .filter(({ alloc }) => alloc.remainingCents > 0)
    .map(({ c, alloc }) => {
      const fundId = idOf(c.fund) ?? funds.operatingId;
      const mid = idOf(c.member);
      if (mid && !people.has(mid)) people.set(mid, memberName(c.member));
      return {
        id: String(c.id),
        title: c.title ?? null,
        status: c.status ?? null,
        requestType: c.request_type ?? null,
        source: c.source ?? null,
        amount: dollars(c.amount),
        amountPaid: dollars(c.amount_paid),
        remainingCents: alloc.remainingCents,
        dueDate: c.due_date ?? null,
        memberId: mid,
        memberName: mid ? people.get(mid)! : null,
        unitId: idOf(c.unit),
        unitNumber: c.unit?.unit_number ?? null,
        fundId,
        fundName: funds.nameOf(fundId),
      };
    });

  const held = unappliedCredit((read.credit ?? []) as any[]);
  const credit = [...held].map(([id, c]) => ({ memberId: id, memberName: people.get(id) ?? "Member", cents: c }));
  return {
    memberId,
    unit,
    members: [...people].map(([id, name]) => ({ id, name })),
    charges,
    credit,
    creditCents: credit.reduce((s, c) => s + c.cents, 0),
    applyOrder: asApplyOrder(read[ORG_GATE_KEY]?.[0]?.allocation_order),
  };
});
