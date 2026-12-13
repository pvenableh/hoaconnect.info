/**
 * GET /api/org/receivables/open?orgId=&memberId= | &unitId= — one household's
 * (or one unit's) open charges, the credit it holds, the community's apply
 * order and the members on the unit, for the Record payment sheet
 * (docs/spec-receivables.md §4). Receivables read: an admin, a board seat
 * (money:read) or a manager with `billing`; then the module check.
 *
 * One Directus request (readItemsBatch): the memberships, funds and
 * organization row every receivables read carries, the open charges, the
 * held-credit rows, the homes each household is or was linked to, and for a
 * unit its members. Each charge names its fund (a null fund reads as
 * Operating), its unit, and `remainingCents`.
 */
import { unappliedCredit } from "#core/shared/funds/balances";
import { responsibleLink } from "#core/shared/billing/split";
import { isOwnerLink, linkedOn } from "#core/shared/money/unit-money";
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
      // `metadata`: a brought-forward fees part ranks with late fees in the apply order.
      fields: [...CHARGE_FIELDS, "metadata"],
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
    homes: {
      collection: "hoa_member_units",
      fields: ["member_id", "end_date", "unit_id.id", "unit_id.unit_number"],
      filter: { unit_id: { ...org }, ...(memberId ? { member_id: { _eq: memberId } } : {}) },
      limit: -1,
    },
    ...(unitId
      ? {
          unit: { collection: "hoa_units", fields: ["id", "unit_number"], filter: { id: { _eq: unitId }, ...org }, limit: 1 },
          unitMembers: {
            collection: "hoa_member_units",
            fields: ["member_id.id", "member_id.first_name", "member_id.last_name", "member_id.status", "start_date", "end_date", "is_primary_unit", "member_type", "status"],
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
        createdAt: c.date_created ?? null,
        part: alloc.part ?? null,
        memberId: mid,
        memberName: mid ? people.get(mid)! : null,
        unitId: idOf(c.unit),
        unitNumber: c.unit?.unit_number ?? null,
        fundId,
        fundName: funds.nameOf(fundId),
      };
    });

  // The homes a payment can be For (§17.2): held today, or with something still owed.
  const today = todayDay();
  const owing = new Set(charges.map((c) => `${c.memberId}:${c.unitId}`));
  const homes = new Map<string, { memberId: string; unitId: string; label: string }>();
  for (const l of (read.homes ?? []) as any[]) {
    const mid = idOf(l.member_id);
    const uid = idOf(l.unit_id);
    if (!mid || !uid || !people.has(mid)) continue;
    const ended = !!l.end_date && String(l.end_date).slice(0, 10) < today;
    if (ended && !owing.has(`${mid}:${uid}`)) continue;
    homes.set(`${mid}:${uid}`, { memberId: mid, unitId: uid, label: l.unit_id?.unit_number ? `Unit ${l.unit_id.unit_number}` : "A home" });
  }

  // Who a unit's charges bill (billing's rule), else the one household owing on it.
  let billingMemberId: string | null = null;
  if (unitId) {
    const owners = ((read.unitMembers ?? []) as any[])
      .filter((l) => isOwnerLink(l) && linkedOn(l, today) && people.has(String(l.member_id?.id)))
      .map((l) => ({ member: String(l.member_id.id), unit: unitId, start_date: l.start_date ?? null, is_primary_unit: l.is_primary_unit ?? null }));
    const owed = new Set(charges.map((c) => c.memberId).filter(Boolean));
    billingMemberId = owners.length ? responsibleLink(owners).member : owed.size === 1 ? [...owed][0]! : null;
  }

  const held = unappliedCredit((read.credit ?? []) as any[]);
  const credit = [...held].map(([id, c]) => ({ memberId: id, memberName: people.get(id) ?? "Member", cents: c }));
  return {
    memberId,
    unit,
    billingMemberId,
    members: [...people].map(([id, name]) => ({ id, name })),
    charges,
    homes: [...homes.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    credit,
    creditCents: credit.reduce((s, c) => s + c.cents, 0),
    applyOrder: asApplyOrder(read[ORG_GATE_KEY]?.[0]?.allocation_order),
  };
});
