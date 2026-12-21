/**
 * GET /api/org/money/desk?orgId=[&month=YYYY-MM] — the collections desk
 * (docs/spec-payments-desk.md §5.2): this month billed, collected and the
 * rate, what is outstanding, and every household that owes with how late it
 * is (core/shared/money/desk.ts). Admins, every board seat, and a manager
 * with `billing`; the payments module.
 *
 * `asks` is for a manager only (plan-payments-easy 4.15): with both the
 * `projects` and `billing` grants, in a community that lets managers ask to
 * Move or Waive, each listed charge says whether it can move and whether the
 * board already has one waiting. Null for everyone else.
 *
 * One batched read. The window is a day wider than the month on each side,
 * because the community's zone is only known once it has been read;
 * summariseMoney cuts the exact month.
 */
import { collectionsDesk } from "#core/shared/money/desk";
import { capabilitiesFor } from "#core/shared/permissions";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { lateFeeSettingsOf } from "#core/shared/billing/late-fee-defaults";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { heldHomes, isHeldCharge } from "#core/shared/money/paid-ahead";
import { requireReceivablesReadFrom } from "#core/server/utils/billing-access";
import { readBatchWithOwners } from "#core/server/utils/quickbooks";
import { needsNameOf, unidentifiedSpec } from "#core/server/utils/unidentified-read";
import { managersMayAskCharges } from "#core/shared/money/charge-asks";
import { deskAsks } from "#core/server/utils/desk-asks";
import { PLAN_FIELDS, planRowOf, planViewOf } from "#core/shared/billing/payment-plan-run";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const month = String(q.month ?? "");
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw createError({ statusCode: 400, message: "month must be YYYY-MM." });

  const [y, m] = month ? (month.split("-").map(Number) as [number, number]) : [new Date().getUTCFullYear(), new Date().getUTCMonth() + 1];
  const window = {
    _between: [new Date(Date.UTC(y, m - 1, -1)).toISOString().slice(0, 10), new Date(Date.UTC(y, m, 2)).toISOString().slice(0, 10)],
  };
  const org = { organization: { _eq: orgId } };

  const { read, lead, owners, setup } = await readBatchWithOwners(
    readItemsBatch,
    {
      members: orgMembersSpec(orgId),
      org: {
        collection: "hoa_organizations",
        filter: { id: { _eq: orgId } },
        fields: ["id", "timezone", "payments_test_mode", "payment_grace_period_days", "books_start_date", "modules"],
        limit: 1,
      },
      funds: { collection: "finance_funds", filter: org, fields: ["id", "name", "kind"], limit: -1 },
      allocations: {
        collection: "payment_allocations",
        filter: {
          ...org,
          kind: { _in: ["payment", "credit_applied", "refund"] },
          _or: [{ date: window }, { payment_request: { due_date: window } }],
        },
        fields: ["id", "kind", "amount", "date", "payment_request", "transaction.status", "transaction.livemode", "transaction.method"],
        limit: -1,
      },
      charges: {
        collection: "payment_requests",
        filter: { ...org, _or: [{ due_date: window }, { status: { _nin: ["paid", "canceled"] } }] },
        fields: [
          "id", "title", "status", "source", "due_date", "amount", "amount_remaining", "fund", "metadata",
          "member.id", "member.first_name", "member.last_name", "unit.id", "unit.unit_number",
        ],
        limit: -1,
      },
      pending: { collection: "payment_transactions", filter: { ...org, status: { _eq: "pending" } }, fields: [...PENDING_TX_FIELDS], limit: -1 },
      unnamed: unidentifiedSpec(orgId),
      people: { collection: "hoa_members", filter: org, fields: ["id", "email", "user.email"], limit: -1 },
      autopay: {
        collection: "payment_methods",
        filter: { ...org, is_autopay: { _eq: true }, status: { _eq: "active" } },
        fields: ["id", "member"],
        limit: -1,
      },
      // Payment plans asked or running (7.1b), with their installment charges.
      plans: { collection: "payment_plans", filter: { ...org, status: { _in: ["asked", "active"] } }, fields: [...PLAN_FIELDS], sort: ["-date_created"], limit: -1 },
      planCharges: {
        collection: "payment_requests",
        filter: { ...org, source: { _eq: "plan" }, status: { _neq: "draft" } },
        fields: ["id", "source", "source_id", "status", "amount", "amount_remaining", "due_date", "metadata"],
        limit: -1,
      },
      // PB.A: paid-ahead lines not posted yet, with their batch's hold switch.
      waiting: {
        collection: "opening_adjustments",
        filter: { ...org, kind: { _eq: "owner" }, status: { _eq: "proposed" } },
        fields: ["id", "kind", "status", "amount", "member", "unit", "approval.lines"],
        limit: -1,
      },
    },
    orgId,
  );
  const members = read.members ?? [];
  const access = await requireReceivablesReadFrom(event, members, seatsOfMembers(members, orgId));
  await requireModule(event, orgId, "payments");
  const hats = await orgHatsFrom(event, members, seatsOfMembers(members, orgId));

  const community = (read.org?.[0] ?? null) as Record<string, any> | null;
  const today = localIsoDate(orgTimeZone(community), new Date());
  const allocations = numericMoney(read.allocations, ["amount"]).map((a: any) => ({ ...a, payment_request: idOf(a.payment_request) }));
  const charges = numericMoney(read.charges, ["amount", "amount_remaining"]).map((c: any) => ({ ...c, fund: idOf(c.fund) }));
  const heldKeys = heldHomes((read.waiting ?? []) as any[]);
  const desk = collectionsDesk({
    today,
    month: month || null,
    allocations,
    charges,
    funds: read.funds as any,
    mode: modeOfOrg(community, isStripeLiveMode()),
    leads: lead,
    graceDays: lateFeeSettingsOf((community ?? {}) as any).graceDays,
    onItsWay: chargesOnTheirWay((read.pending ?? []) as any[]),
    held: new Set(charges.filter((c: any) => isHeldCharge(c, heldKeys)).map((c: any) => String(c.id))),
    withEmail: new Set(((read.people ?? []) as any[]).filter((p) => p.email || p.user?.email).map((p) => String(p.id))),
    autopay: new Set(((read.autopay ?? []) as any[]).map((p) => idOf(p.member)).filter(Boolean) as string[]),
    booksStart: community?.books_start_date ?? null,
  });

  // A manager's asks (the same test as requireMoveWaiveAsk, plus the desk's own
  // `billing`): an admin or a board seat asks from the board's Charges list.
  const managerAsks =
    !lead &&
    !hats.isAdmin &&
    !capabilitiesFor(hats.offices).includes("money:enter") &&
    hats.managerGrants?.projects === true &&
    hats.managerGrants?.billing === true &&
    managersMayAskCharges(community?.modules);
  const asks = managerAsks ? await deskAsks(orgId, desk.households.flatMap((h) => h.chargeIds)) : null;

  // Who makes the bills: the desk only offers to set up dues where it is us.
  const elsewhere = owners.charge === "other_system";
  const billedBy = elsewhere ? "other_system" : lead || setup === "quickbooks_bookkeeper_bills" ? "quickbooks" : "app";
  const ours = !lead && !elsewhere;

  return {
    ...desk,
    asks,
    plans: ((read.plans ?? []) as any[])
      .map(planRowOf)
      .map((p) => planViewOf(p, (read.planCharges ?? []) as any[], { today, graceDays: lateFeeSettingsOf((community ?? {}) as any).graceDays, onTheirWay: chargesOnTheirWay((read.pending ?? []) as any[]) })),
    quickbooksLeads: lead,
    billedBy,
    needsName: needsNameOf(read.unnamed),
    access: {
      // While QuickBooks or another system leads, money is recorded and reminded there.
      canRecord: access.canRecord && ours,
      canRemind: access.canRecord && ours,
      canStatements: access.canRecord,
      canBill: (hats.isAdmin || capabilitiesFor(hats.offices).includes("money:bill")) && billedBy === "app",
      // Credits are asked by an admin or a board seat (D-28), never a billing manager.
      canCredit: (hats.isAdmin || capabilitiesFor(hats.offices).includes("money:enter")) && ours,
    },
  };
});
