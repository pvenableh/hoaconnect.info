/**
 * GET /api/org/money/my-charges?orgId= — the caller's own charges, each with
 * the name of the fund it lands in, and the credit they hold (not yet applied
 * to a charge), for the resident's payments page (docs/spec-funds.md §6: the
 * statement is grouped by fund).
 *
 * Members read their own charges in Directus but not `finance_funds` or
 * `payment_allocations`, so this reads with the server token and scopes every
 * read itself: 403 unless the caller is an active member of this community;
 * charges are this community's rows whose member is the caller (draft ones
 * left out), and credit counts only the caller's own allocation rows. A
 * charge with no fund set reads as Operating. Nothing about other funds, or
 * other households, is returned.
 *
 * Each open charge carries `credit_covers`: how much of it the held credit
 * will pay when the billing worker next applies it (creditCoverage, in the
 * community's apply order). The owner's Pay amount is what is left after it.
 *
 * While QuickBooks leads (`quickbooks_leads`, read inside the same batch;
 * docs/spec-quickbooks.md Decided 12, core/shared/quickbooks/owner-view.ts):
 * no charge is `payable`, only mirrored charges are `counted` in the balance,
 * the credit is the mirror's unapplied payments only, and `credit_covers` is
 * 0 (QuickBooks applies credit, not the billing worker).
 *
 * An owner's representative whose unit link has billing on
 * (core/shared/billing/managed.ts) also gets that unit's owner's charges for
 * the unit, each with `for_owner: { name, unit }`. `credit_covers` on those
 * nets the owner's credit; the credit itself is not returned.
 *
 * For the owner's bills (docs/spec-payments-owner.md §2.2): each charge's
 * `unit: { id, label }` (a charge with none sits on the home unit), the
 * caller's current `units`, `apply_order` and `autopay.on`, all in the one batch.
 *
 * `balance` is the three balance lines (§5A), from the same rows.
 *
 * A charge with a bank payment still clearing (a `pending` transaction naming
 * it, spec-payments-exact §3) carries `on_its_way: true`: the page says "On its
 * way" and offers no second payment. Read in the same batch.
 */
import { unappliedCredit } from "#core/shared/funds/balances";
import { countsInBalance, creditRowsFor, payableOnline } from "#core/shared/quickbooks/owner-view";
import { ownerViewAllocFields, ownerViewChargeFields, ownerViewOf, readBatchWithOwners } from "#core/server/utils/quickbooks";
import { chargeFundName } from "#core/shared/billing/charge-detail";
import { asApplyOrder, creditCoverage } from "#core/shared/funds/allocate";
import { toAllocCharge } from "#core/server/utils/allocations";
import { isCurrentLink } from "#core/shared/members/residency";
import { forOwner, managedChargeFor, type ChargeForOwner, type OwnLink } from "#core/shared/billing/managed";
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { billingLinksSpec, readManagedOwners } from "#core/server/utils/managed-billing";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { ownerBalanceFromRows } from "#core/shared/money/owner-balance";
import type { PendingTx } from "#core/shared/money/my-account";
import { allocRowOf, statementChargeOf } from "#core/shared/money/statement-rows";
import { planLineOf, planRulesOf } from "#core/shared/billing/payment-plan";
import { heldByPlans, planRowOf, planViewOf, PLAN_FIELDS, type PlanRow } from "#core/shared/billing/payment-plan-run";
import { lateFeeSettingsOf } from "#core/shared/billing/late-fee-defaults";
import { dayInZone } from "#core/shared/billing/dues-plan";
import { BILLING_TIMEZONE } from "#core/server/utils/dues-setup";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { noticeView, waysSpecs } from "#core/server/utils/ways-to-pay";
import { householdWays } from "#core/shared/payments/household";
import { paymentOptionsOf } from "#core/shared/payments/options";

const CHARGE_FIELDS = [
  "id", "title", "description", "status", "request_type", "source", "amount", "amount_paid", "amount_remaining",
  "due_date", "paid_at", "reminder_sent_at", "organization", "member", "fund.id", "fund.name", "date_created",
  "source_id", "unit.id", "unit.unit_number", "period_start", "metadata",
];

const OPEN = new Set(["active", "overdue", "partially_paid"]);

const unitLabel = (n: string | null | undefined): string => {
  const s = String(n ?? "").trim();
  return !s ? "Unit" : /^unit\b/i.test(s) ? s : `Unit ${s}`;
};

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");

  const { read, lead, link } = await readBatchWithOwners(readItemsBatch, {
    charges: {
      collection: "payment_requests",
      filter: { _and: [{ organization: { _eq: orgId } }, { member: { user: { _eq: String(userId) } } }, { status: { _neq: "draft" } }] },
      fields: [...CHARGE_FIELDS, ...ownerViewChargeFields()],
      sort: ["-date_created"],
      limit: 500,
    },
    operating: {
      collection: "finance_funds",
      filter: { organization: { _eq: orgId }, kind: { _eq: "operating" } },
      fields: ["id", "name"],
      limit: 1,
    },
    allocations: {
      collection: "payment_allocations",
      filter: { organization: { _eq: orgId }, member: memberId ? { _eq: memberId } : { user: { _eq: String(userId) } } },
      fields: ["member", "payment_request", "amount", "refund_ref", "kind", "date", "fund", ...ownerViewAllocFields()],
      limit: -1,
    },
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      // is_demo: the demo community takes no payments (paymentintent refuses), so
      // the pay sheet says so instead of asking for an intent it will not get.
      fields: ["allocation_order", "is_demo", "payment_plan_rules", "payment_grace_period_days"],
      limit: 1,
    },
    pending: pendingSpec(memberId ? { _eq: memberId } : { user: { _eq: String(userId) } }),
    plans: plansSpec(memberId ? { _eq: memberId } : { user: { _eq: String(userId) } }),
    units: {
      collection: "hoa_member_units",
      filter: { member_id: memberId ? { id: { _eq: memberId } } : { user: { _eq: String(userId) } } },
      fields: ["unit_id.id", "unit_id.unit_number", "is_primary_unit", "end_date"],
      limit: 100,
    },
    methods: {
      collection: "payment_methods",
      filter: { organization: { _eq: orgId }, member: memberId ? { _eq: memberId } : { user: { _eq: String(userId) } }, is_autopay: { _eq: true }, status: { _eq: "active" } },
      fields: ["id"],
      limit: 1,
    },
    ...((memberId ? { managing: billingLinksSpec(orgId, memberId) } : {}) as { managing: ReadSpec }),
    // Ways to pay (spec-payment-options §5), flag on only: no new field is named otherwise.
    ...((memberId && paymentOptionsOn() ? waysSpecs(orgId, { _eq: memberId }) : {}) as Record<string, ReadSpec>),
  }, orgId, ["cdc_since", "status"]);
  const { charges, operating, allocations, org, pending } = read;
  const managing = (read.managing ?? []) as OwnLink[];

  const op = ((operating ?? []) as Array<{ id?: string; name?: string | null }>)[0];
  const orgRow = ((org ?? []) as Array<{ allocation_order?: string | null; is_demo?: boolean | null; payment_plan_rules?: unknown; payment_grace_period_days?: number | null }>)[0];
  const order = asApplyOrder(orgRow?.allocation_order);
  // §4.1 of spec-quickbooks-push.md: flag off, `statement` is `lead` as before.
  const statement = ownerViewOf({ lead, link });
  const creditOf = (member: string, rows: any[]) => (unappliedCredit(creditRowsFor(statement, rows)).get(member) ?? 0) / 100;
  // How much of each of one member's open charges their held credit will pay.
  const coversOf = (held: number, rows: any[]) =>
    held > 0 && !lead ? creditCoverage(Math.round(held * 100), rows.filter((c) => OPEN.has(String(c.status))).map(toAllocCharge), order) : new Map<string, number>();
  // The caller's current units, the home (primary, or the only one) first.
  const links = ((read.units ?? []) as any[]).filter((l) => l.unit_id && isCurrentLink(l, new Date()));
  const home = links.find((l) => l.is_primary_unit) ?? (links.length === 1 ? links[0] : undefined);
  const unitOfLink = (l: any) => ({ id: String(l.unit_id?.id ?? l.unit_id), label: unitLabel(l.unit_id?.unit_number) });
  const units = links
    .map((l) => ({ ...unitOfLink(l), home: l === home }))
    .sort((a, b) => Number(b.home) - Number(a.home) || a.label.localeCompare(b.label, "en-US", { numeric: true }));
  const unitById = new Map(units.map((u) => [u.id, { id: u.id, label: u.label }]));
  // The unit a charge of the caller's own is on: its own, else the home.
  const ownUnit = (c: any) => {
    const id = c.unit ? String(c.unit.id ?? c.unit) : null;
    if (!id) return home ? unitById.get(unitOfLink(home).id)! : null;
    return unitById.get(id) ?? { id, label: unitLabel(c.unit?.unit_number) };
  };
  const view = (c: any, covers: Map<string, number>, onTheirWay: Set<string>, unit: { id: string; label: string } | null, held: Set<string>, owner?: ChargeForOwner) => {
    const fund = c.fund && typeof c.fund === "object" ? c.fund : null;
    // The metadata stays on the server; only a brought-forward balance's part is said.
    const { metadata, ...row } = c;
    return {
      ...row,
      ...(c.request_type === "balance_forward" ? { balance_part: metadata?.part === "fees" ? "fees" : "assessments" } : {}),
      unit,
      fund: fund?.id ?? op?.id ?? null,
      fundName: chargeFundName(c, op) ?? "Operating",
      credit_covers: (covers.get(String(c.id)) ?? 0) / 100,
      payable: payableOnline(statement, c),
      counted: countsInBalance(statement, c),
      on_its_way: onTheirWay.has(String(c.id)),
      // An installment says which; a charge an asked plan covers is held, still payable.
      ...(c.source === "plan" && planLineOf(metadata) ? { plan_line: { n: planLineOf(metadata)!.n, of: planLineOf(metadata)!.of } } : {}),
      ...(held.has(String(c.id)) ? { held_by_plan: true } : {}),
      ...(owner ? { for_owner: owner } : {}),
    };
  };

  const own = (charges ?? []) as any[];
  const credit = memberId ? creditOf(String(memberId), (allocations ?? []) as any[]) : 0;
  const covers = coversOf(credit, own);
  // The three balance lines (§5A), from these same rows: the caller's own household only.
  const now = new Date().toISOString();
  const balance = ownerBalanceFromRows(
    {
      charges: own.map((c) => statementChargeOf(c, String(memberId ?? ""))),
      allocations: ((allocations ?? []) as any[]).map(allocRowOf),
      pending: (pending ?? []) as PendingTx[],
      quickbooks: lead ? (link ?? {}) : null,
      operatingFundId: op?.id ?? "",
    },
    { today: now.slice(0, 10), now },
  );
  // A month a pay-ahead bank payment is paying, once posted, reads on its way (spec-payments-owner §2.9.6).
  const ownOnTheirWay = chargesOnTheirWay((pending ?? []) as any[], own);
  const ownPlans = ((read.plans ?? []) as any[]).map(planRowOf);
  const ownHeld = heldByPlans(ownPlans);
  const managed = memberId && managing.length ? await managedCharges(String(memberId)) : null;
  return {
    ...waysOf(),
    balance,
    charges: [...own.map((c) => view(c, covers, ownOnTheirWay, ownUnit(c), ownHeld)), ...(managed?.charges ?? [])],
    // Payment plans (docs/spec-payment-plans.md §8.1): the caller's own, and a managed owner's on the unit.
    plans: [...ownPlans.map((p) => planOf(p, own, ownOnTheirWay)), ...(managed?.plans ?? [])],
    plan_rules: planRulesOf(orgRow?.payment_plan_rules),
    credit,
    quickbooks_leads: lead,
    demo: orgRow?.is_demo === true,
    units,
    apply_order: order,
    autopay: { on: ((read.methods ?? []) as unknown[]).length > 0 },
  };

  /** `ways`, `notices` and whether the app still takes payments online; nothing while the flag is off. */
  function waysOf() {
    const rows = read as unknown as Record<string, any[]>;
    const waysOrg = rows.waysOrg?.[0];
    if (!waysOrg) return {};
    const billUrl = `/${waysOrg.slug ?? ""}/payments`;
    const open = own.filter((c) => countsInBalance(lead, c));
    return {
      online: paymentOptionsOf(waysOrg).methods.online,
      notices: (rows.waysNotices ?? []).map(noticeView),
      ways: householdWays(
        { org: waysOrg, payTo: rows.waysPayTo ?? [], funds: rows.waysFunds ?? [], charges: open, onTheirWay: ownOnTheirWay, covers, order, units, notices: rows.waysNotices ?? [], balances: rows.waysBalances ?? [] },
        { today: new Date().toISOString().slice(0, 10), billUrl, onlineUrl: lead ? null : billUrl },
      ),
    };
  }

  /** A household's plans, but not the asks taken back. */
  function plansSpec(member: Record<string, unknown>) {
    return { collection: "payment_plans", filter: { organization: { _eq: orgId }, member, status: { _neq: "withdrawn" } }, fields: [...PLAN_FIELDS], sort: ["-date_created"], limit: 50 };
  }

  function planOf(plan: PlanRow, rows: any[], onTheirWay: Set<string>) {
    return planViewOf(plan, rows as never, { today: dayInZone(BILLING_TIMEZONE()), graceDays: lateFeeSettingsOf((orgRow ?? {}) as never).graceDays, onTheirWay });
  }

  /** Bank payments still clearing for these members (spec-payments-exact §3). */
  function pendingSpec(member: Record<string, unknown>) {
    return {
      collection: "payment_transactions",
      filter: { organization: { _eq: orgId }, member, status: { _eq: "pending" } },
      fields: [...PENDING_TX_FIELDS, "id", "amount", "convenience_fee"],
      limit: 200,
    };
  }

  /** The charges the caller manages for an owner. All of the owner's are read, so their credit is spread as it will be applied; only the managed unit's leave. */
  async function managedCharges(caller: string) {
    const owners = await readManagedOwners(orgId, caller, managing);
    if (!owners.length) return null;
    const ids = owners.map((o) => o.memberId);
    const theirs = await readItemsBatch({
      charges: {
        collection: "payment_requests",
        filter: { _and: [{ organization: { _eq: orgId } }, { member: { _in: ids } }, { status: { _neq: "draft" } }] },
        fields: CHARGE_FIELDS,
        sort: ["-date_created"],
        limit: 500,
      },
      allocations: {
        collection: "payment_allocations",
        filter: { organization: { _eq: orgId }, member: { _in: ids }, payment_request: { _null: true } },
        fields: ["member", "payment_request", "amount", "refund_ref"],
        limit: 2000,
      },
      pending: pendingSpec({ _in: ids }),
      plans: plansSpec({ _in: ids }),
    });
    const onTheirWay = chargesOnTheirWay((theirs.pending ?? []) as any[], (theirs.charges ?? []) as any[]);
    const plans = ((theirs.plans ?? []) as any[]).map(planRowOf);
    const held = heldByPlans(plans);
    const theirPlans = plans
      .filter((p) => owners.some((o) => o.memberId === p.member && o.units.some((u) => u.id === p.unit)))
      .map((p) => planOf(p, (theirs.charges ?? []) as any[], onTheirWay));
    const charges = owners.flatMap((o) => {
      const rows = ((theirs.charges ?? []) as any[]).filter((c) => String(c.member?.id ?? c.member) === o.memberId);
      const spread = coversOf(creditOf(o.memberId, (theirs.allocations ?? []) as any[]), rows);
      return rows.flatMap((c) => {
        const mine = managedChargeFor([o], c);
        if (!mine) return [];
        const unit = { id: mine.unit.id, label: unitLabel(mine.unit.number) };
        return [view(c, spread, onTheirWay, unit, held, { ...forOwner(mine), memberId: o.memberId })];
      });
    });
    return { charges, plans: theirPlans };
  }
});
