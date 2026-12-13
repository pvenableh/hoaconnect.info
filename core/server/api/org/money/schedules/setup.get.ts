/**
 * GET /api/org/money/schedules/setup?orgId= — what the dues wizard starts from
 * (docs/spec-payments-desk.md §4): the homes with their owners, dues rates and
 * percentage interest, the open funds, the books start date and the late-fee
 * sentence. Admin or the Treasurer (money:bill), one batched read.
 */
import { lateFeeSentence, lateFeeSettingsOf } from "#core/shared/billing/late-fee-defaults";
import { billableLinksOf, dayInZone, unitFactsOf } from "#core/shared/billing/dues-plan";
import { byUnitLabel, responsibleLink } from "#core/shared/billing/split";
import { activeMembersOf, BILLING_TIMEZONE, booksStartOf, duesSpecs, installmentsReady } from "#core/server/utils/dues-setup";
import { readBatchWithLead } from "#core/server/utils/quickbooks";
import { fundsOnFor } from "#core/server/utils/funds";
import { lateFeeFundFor } from "#core/shared/billing/schedule-fund";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      members: orgMembersSpec(orgId),
      names: { collection: "hoa_members", filter: { organization: { _eq: orgId } }, fields: ["id", "first_name", "last_name"], limit: -1 },
      ...duesSpecs(orgId),
    },
    orgId
  );
  await requireMoneyBillFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");

  const org = (read.org as any[])?.[0] ?? {};
  const names = new Map((read.names as any[]).map((m) => [String(m.id), [m.first_name, m.last_name].filter(Boolean).join(" ")]));
  const today = dayInZone(BILLING_TIMEZONE());
  const links = billableLinksOf(read.links as any[], activeMembersOf(read.members as any[])).filter(
    (l) => (l.member_type ?? "owner") === "owner" && !(l.end_date && String(l.end_date).slice(0, 10) < today)
  );
  const units = unitFactsOf(read.units as any[])
    .map((u) => {
      const own = links.filter((l) => l.unit === u.unitId);
      const primary = own.length ? responsibleLink(own).member : null;
      return {
        id: u.unitId,
        label: u.label,
        duesRate: u.duesRateCents == null ? null : u.duesRateCents / 100,
        weight: u.weight,
        owners: own.map((l) => ({ memberId: l.member, name: names.get(l.member) || "Owner", primary: l.member === primary })),
      };
    })
    .sort((a, b) => byUnitLabel({ label: a.label, unitId: a.id }, { label: b.label, unitId: b.id }));

  const fee = lateFeeSettingsOf(org);
  // With the funds module off, dues land in Operating: no other fund is offered (4.6).
  const fundsOn = await fundsOnFor(event, orgId);
  const operating = lateFeeFundFor(read.funds as any[]);
  return {
    quickbooksLeads: lead,
    booksStart: booksStartOf(org),
    /** Monthly installments can be chosen (PB.9a's field exists). */
    installments: installmentsReady(),
    today,
    lateFee: fee.enabled && fee.amount > 0 ? lateFeeSentence(fee) : null,
    units,
    funds: (read.funds as any[])
      .filter((f) => f.status !== "closed" && (fundsOn || String(f.id) === operating))
      .map((f) => ({ id: String(f.id), name: String(f.name ?? ""), kind: String(f.kind ?? "") })),
  };
});
