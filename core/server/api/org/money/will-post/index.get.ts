/**
 * GET /api/org/money/will-post?orgId= — the late fees and interest the
 * billing worker will post tomorrow (docs/spec-payments-desk.md §19.7, D-46).
 * Answered from the worker's own function (`planFeesAndInterest`) with
 * `asOf` = tomorrow, on the same rows: every charge, the allocations, bank
 * payments clearing, held paid-ahead homes, and the held credit the worker
 * applies first. A charge a stored autopay notice holds is left out, as the
 * worker leaves it. Whether a past run failed is Stripe's to say and is not
 * asked here: a charge autopay may take or hold is listed `mayBeHeld`.
 *
 * Admins, board seats and a billing manager may read it (the collections
 * desk's readers); `canSkip` is money:bill. While QuickBooks leads nothing
 * posts, so the list is empty.
 */
import { capabilitiesFor } from "#core/shared/permissions";
import { asApplyOrder } from "#core/shared/funds/allocate";
import { autopayHoldsFromStored } from "#core/shared/billing/autopay";
import { heldCreditInMemory, planFeesAndInterest, type WillPostRow } from "#core/shared/billing/collection-rules";
import { addDays, rangeLabel } from "#core/shared/billing/interest";
import { dayInZone } from "#core/shared/billing/dues-plan";
import { BILLING_TIMEZONE } from "#core/server/utils/dues-setup";
import { requireReceivablesReadFrom } from "#core/server/utils/billing-access";
import { readCollectionInputs } from "#core/server/utils/interest-to-date";

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const { members, methods } = await readItemsBatch({
    members: orgMembersSpec(orgId),
    methods: {
      collection: "payment_methods",
      filter: { organization: { _eq: orgId }, is_autopay: { _eq: true }, status: { _eq: "active" } },
      fields: ["id", "member", "is_autopay", "status", "autopay_day", "autopay_scope", "autopay_ceiling", "autopay_authorized_at"],
      limit: -1,
    },
  });
  await requireReceivablesReadFrom(event, members ?? [], seatsOfMembers(members ?? [], orgId));
  await requireModule(event, orgId, "payments");
  const hats = await orgHatsFrom(event, members ?? [], seatsOfMembers(members ?? [], orgId));

  const asOf = addDays(dayInZone(BILLING_TIMEZONE()), 1);
  const inputs = await readCollectionInputs(orgId, { names: true });
  if (inputs.lead) return { asOf, rows: [] as WillPostRow[], quickbooksLeads: true, canSkip: false };

  const credited = heldCreditInMemory(inputs.charges as any[], inputs.creditRows ?? [], asApplyOrder(inputs.org.allocation_order), inputs.operatingFundId, asOf);
  const autopay = autopayHoldsFromStored(
    asOf,
    ((methods ?? []) as any[]).map((m) => ({ ...m, member: String(m.member?.id ?? m.member), autopay_ceiling: m.autopay_ceiling == null ? null : Number(m.autopay_ceiling) })),
    credited.charges.filter((c: any) => c.source !== "quickbooks"),
    inputs.onTheirWay,
  );
  const plan = planFeesAndInterest({
    org: inputs.org,
    charges: credited.charges,
    allocations: [...inputs.allocations, ...credited.allocations],
    asOf,
    onTheirWay: new Set([...inputs.onTheirWay, ...autopay.held]),
    waivedInterest: inputs.waivedInterest,
    closedPlanLines: inputs.closedPlanLines,
  });

  const byId = new Map(inputs.charges.map((c) => [c.id, c]));
  const who = (memberId: string, unitId: string | null) => ({
    memberId,
    name: inputs.people?.get(memberId) ?? "Member",
    unitId,
    unit: unitId ? (inputs.units?.get(unitId) ?? null) : null,
  });
  const rows: WillPostRow[] = [
    ...plan.lateFees.map((d) => {
      const parentTitle = byId.get(d.charge)?.title ?? "charge";
      const cents = Math.round(d.amount * 100);
      return { kind: "late_fee" as const, parentId: d.charge, parentTitle, ...who(d.member, d.unit), cents, period: d.period, label: `Late fee ${usd(cents)} on ${parentTitle}` };
    }),
    ...plan.interest.map((d) => {
      const parentTitle = byId.get(d.parent)?.title ?? "charge";
      return { kind: "interest" as const, parentId: d.parent, parentTitle, ...who(d.member, d.unit), cents: d.cents, period: d.month, label: `Interest ${usd(d.cents)} on ${parentTitle}, ${rangeLabel(d.from, d.to)}` };
    }),
  ]
    .map((r) => (autopay.mayBeHeld.has(r.parentId) ? { ...r, mayBeHeld: true } : r))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.unit ?? "").localeCompare(b.unit ?? "") || a.kind.localeCompare(b.kind));

  return { asOf, rows, quickbooksLeads: false, canSkip: hats.isAdmin || capabilitiesFor(hats.offices).includes("money:bill") };
});
