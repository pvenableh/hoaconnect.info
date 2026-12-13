/**
 * GET /api/org/money/will-post?orgId= — the late fees and interest the
 * billing worker will post tomorrow (docs/spec-payments-desk.md §19.7, D-46).
 * Answered from the worker's own function (`planFeesAndInterest`) with
 * `asOf` = tomorrow, on the same rows: every charge, the allocations, bank
 * payments clearing, held paid-ahead homes, and the held credit the worker
 * applies first. A charge an autopay notice will hold is not known here (the
 * worker learns that from Stripe), so such a fee can show and then not post.
 *
 * Admins, board seats and a billing manager may read it (the collections
 * desk's readers); `canSkip` is money:bill. While QuickBooks leads nothing
 * posts, so the list is empty.
 */
import { capabilitiesFor } from "#core/shared/permissions";
import { asApplyOrder } from "#core/shared/funds/allocate";
import { heldCreditInMemory, planFeesAndInterest } from "#core/shared/billing/collection-rules";
import { addDays, rangeLabel } from "#core/shared/billing/interest";
import { dayInZone } from "#core/shared/billing/dues-plan";
import { BILLING_TIMEZONE } from "#core/server/utils/dues-setup";
import { requireReceivablesReadFrom } from "#core/server/utils/billing-access";
import { readCollectionInputs } from "#core/server/utils/interest-to-date";

export interface WillPostRow {
  kind: "late_fee" | "interest";
  parentId: string;
  parentTitle: string;
  memberId: string;
  name: string;
  unitId: string | null;
  unit: string | null;
  cents: number;
  /** What a skip names: `once` or `YYYY-MM` for a late fee; `YYYY-MM` for interest. */
  period: string;
  /** "Late fee $25.00 on Monthly dues — December 2026", "Interest $6.58 on …, Dec 1–31". */
  label: string;
}

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const { members } = await readItemsBatch({ members: orgMembersSpec(orgId) });
  await requireReceivablesReadFrom(event, members ?? [], seatsOfMembers(members ?? [], orgId));
  await requireModule(event, orgId, "payments");
  const hats = await orgHatsFrom(event, members ?? [], seatsOfMembers(members ?? [], orgId));

  const asOf = addDays(dayInZone(BILLING_TIMEZONE()), 1);
  const inputs = await readCollectionInputs(orgId, { names: true });
  if (inputs.lead) return { asOf, rows: [] as WillPostRow[], quickbooksLeads: true, canSkip: false };

  const credited = heldCreditInMemory(inputs.charges as any[], inputs.creditRows ?? [], asApplyOrder(inputs.org.allocation_order), inputs.operatingFundId, asOf);
  const plan = planFeesAndInterest({
    org: inputs.org,
    charges: credited.charges,
    allocations: [...inputs.allocations, ...credited.allocations],
    asOf,
    onTheirWay: inputs.onTheirWay,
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
  ].sort((a, b) => a.name.localeCompare(b.name) || (a.unit ?? "").localeCompare(b.unit ?? "") || a.kind.localeCompare(b.kind));

  return { asOf, rows, quickbooksLeads: false, canSkip: hats.isAdmin || capabilitiesFor(hats.offices).includes("money:bill") };
});
