/**
 * GET /api/org/money/my-charges/[id]?orgId= — one of the caller's own charges,
 * for the resident's charge page (/[slug]/payments/:id): the charge, the late
 * fees it drew, the payments that cover it, and the board's waive and move
 * approvals on them.
 *
 * Members can read their own charges and transactions in Directus, but not
 * `money_approvals` or `payment_allocations` (which say which charges each
 * payment paid, docs/spec-funds.md §2). So this reads with the server token,
 * and scopes every read itself:
 *
 *  - 403 unless the caller is an active member of this community;
 *  - the charge is read only among this community's rows whose member is the
 *    caller (`member.user`, the member policy's own-rows rule), so someone
 *    else's charge, or one in another community, is a 404;
 *  - payments come from the charge member's own allocation rows, in this
 *    community, each with its transaction;
 *  - the charge and its fees carry their fund's name (none: Operating);
 *  - approvals are cut to kind, state, amount and decided date: never who
 *    asked, who voted, or why (approvalView).
 *
 * Two round trips: the charge first (the rest hang on its member and fees).
 * An offline payment's method, reference and day received
 * (docs/spec-receivables.md §2) are read once those fields exist
 * (RECEIVABLES_FIELDS=1); before that the receipt says "Recorded by your
 * community".
 *
 * While QuickBooks leads (read inside the second batch; docs/spec-quickbooks.md
 * Decided 12): `payable` is false for every charge and `credit` is the
 * mirror's unapplied payments only (core/shared/quickbooks/owner-view.ts).
 *
 * A charge that is not the caller's is read again as one they manage for a
 * unit's owner (core/shared/billing/managed.ts), and is a 404 when it isn't.
 * That answer carries `for_owner`, only the managed unit of the owner's, and
 * no more of the owner's credit than this charge could take.
 */
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { creditRowsFor, payableOnline } from "#core/shared/quickbooks/owner-view";
import { ownerViewChargeFields, ownerViewOf, quickbooksPushOn, readBatchWithOwners } from "#core/server/utils/quickbooks";
import {
  approvalView,
  chargeDetailFilter,
  chargeFundName,
  managedDetailFilter,
  movedToPlanCents,
  paymentsFromAllocations,
  planInstallmentOf,
  planOfMeta,
  splitChargeAndFees,
  type ChargeApprovalView,
  type StoredAllocation,
} from "#core/shared/billing/charge-detail";
import { forOwner, managedChargeFor, type ChargeForOwner, type OwnLink } from "#core/shared/billing/managed";
import { billingLinksSpec, readManagedOwners } from "#core/server/utils/managed-billing";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { readHousehold } from "#core/server/utils/ways-to-pay";
import { paymentOptionsOf } from "#core/shared/payments/options";

const CHARGE_FIELDS = [
  "id", "title", "description", "status", "request_type", "source", "source_id",
  "amount", "amount_paid", "amount_remaining", "due_date", "paid_at", "period_start", "period_end",
  "waiver", "withdrawn_at", "organization", "metadata", "member.id", "unit.unit_number", "fund.id", "fund.name",
  "member.units.is_primary_unit", "member.units.end_date", "member.units.unit_id.unit_number",
];

const TRANSACTION_FIELDS = ["id", "amount", "status", "date_created", "stripe_payment_method", "last4", "stripe_payment_intent_id", "stripe_charge_id", "receipt_url", "metadata"];
/** The receivables fields, only once the instance has them. */
const allocationFields = () => [
  "kind", "amount", "payment_request", "refund_ref",
  ...[...TRANSACTION_FIELDS, ...(receivablesFieldsOn() ? ["method", "reference", "received_on"] : []), ...(quickbooksPushOn() ? ["origin"] : [])].map((f) => `transaction.${f}`),
];

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const id = String(getRouterParam(event, "id") || "");
  if (!id) throw createError({ statusCode: 400, message: "A charge id is required" });

  const { memberId: callerId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");

  const { charges } = await readItemsBatch({
    charges: {
      collection: "payment_requests",
      filter: chargeDetailFilter(orgId, String(userId), id),
      fields: [...CHARGE_FIELDS, ...ownerViewChargeFields()],
      sort: ["date_created"],
      limit: 50,
    },
  });
  let { charge, lateFees } = splitChargeAndFees((charges ?? []) as any[], id);
  let owner: ChargeForOwner | null = null;
  if (!charge && callerId) {
    const managed = await managedDetail(String(callerId));
    if (managed) ({ charge, lateFees, owner } = managed);
  }
  if (!charge) throw createError({ statusCode: 404, message: "No such charge of yours in this community." });
  // The household's ways to pay (spec-payment-options §5): the owner's when the charge is one the caller manages.
  const waysRead = paymentOptionsOn() && callerId ? await readHousehold(orgId, String(callerId), owner ? String(charge.member?.id ?? charge.member) : null, String(charge.id)) : null;

  const memberId = typeof charge.member === "object" && charge.member ? String(charge.member.id) : String(charge.member);
  const subjects = [String(charge.id), ...lateFees.map((f: any) => String(f.id))];
  // A payment plan that closed it or its fees (7.3): what moved, so the page says so.
  const planIds = [...new Set([charge, ...lateFees].map((c: any) => planOfMeta(c.metadata)).filter((x): x is string => !!x))];
  // A plan payment billed in parts (7.3 walk): its other parts, so the page gives the whole payment.
  const planLine = charge.source === "plan" && charge.source_id ? String(charge.source_id) : null;

  const { read, lead, link } = await readBatchWithOwners(readItemsBatch, {
    allocations: {
      collection: "payment_allocations",
      filter: { organization: { _eq: orgId }, member: { _eq: memberId } },
      fields: allocationFields(),
      sort: ["date_created"],
      limit: 2000,
    },
    operating: {
      collection: "finance_funds",
      filter: { organization: { _eq: orgId }, kind: { _eq: "operating" } },
      fields: ["id", "name"],
      limit: 1,
    },
    approvals: {
      collection: "money_approvals",
      filter: { organization: { _eq: orgId }, charge: { _in: subjects }, kind: { _in: ["waive", "move"] } },
      fields: ["charge", "kind", "state", "amount", "decided_at"],
      sort: ["date_created"],
      limit: 100,
    },
    // A bank payment still clearing on it (spec-payments-exact §3): "On its way", no second payment.
    pending: {
      collection: "payment_transactions",
      filter: { organization: { _eq: orgId }, member: { _eq: memberId }, status: { _eq: "pending" } },
      fields: [...PENDING_TX_FIELDS],
      limit: 200,
    },
    ...(planIds.length
      ? { plans: { collection: "payment_plans", filter: { organization: { _eq: orgId }, id: { _in: planIds } }, fields: ["id", "moved"], limit: planIds.length } }
      : {}),
    ...(planLine
      ? {
          planParts: {
            collection: "payment_requests",
            filter: { organization: { _eq: orgId }, member: { _eq: memberId }, source: { _eq: "plan" }, source_id: { _eq: planLine } },
            fields: ["id", "source_id", "amount", "metadata"],
            limit: 500,
          },
        }
      : {}),
  }, orgId);
  const { allocations, operating, approvals, pending } = read;
  const moved = movedToPlanCents([charge, ...lateFees] as any[], ((read as { plans?: unknown[] }).plans ?? []) as any[]);

  const op = (operating ?? [])[0] as { name?: string | null } | undefined;
  // `metadata` is read for the plan only: the page is not given the rest of it.
  const withFund = <T extends { fund?: any; id?: any; metadata?: unknown }>({ metadata: _m, ...c }: T) => ({
    ...c,
    fundName: chargeFundName(c, op),
    moved_to_plan: moved.has(String(c.id)) ? moved.get(String(c.id))! / 100 : null,
  });

  // The member's held credit (rows with no charge), from the rows already read:
  // the page's Pay button names no amount while credit is held, because the
  // pay sheet nets the part of it this charge will take.
  let creditCents = 0;
  // §4.1 of spec-quickbooks-push.md: flag off, `view` is `lead` as before.
  const view = ownerViewOf({ lead, link });
  for (const a of creditRowsFor(view, (allocations ?? []) as Array<{ payment_request?: unknown; amount?: unknown; refund_ref?: unknown }>)) {
    if (a.payment_request == null) creditCents += Math.round((Number(a.amount) || 0) * 100);
  }

  return {
    ...(waysRead ? { ways: waysRead.ways, notices: waysRead.notices, online: paymentOptionsOf(waysRead.org).methods.online } : {}),
    charge: { ...withFund(charge), installment: planInstallmentOf(charge, ((read as { planParts?: unknown[] }).planParts ?? []) as any[]), payable: payableOnline(view, charge), on_its_way: chargesOnTheirWay((pending ?? []) as any[]).has(String(charge.id)) },
    credit: Math.min(Math.max(0, creditCents) / 100, owner ? Number(charge.amount_remaining ?? charge.amount) || 0 : Infinity),
    ...(owner ? { for_owner: owner } : {}),
    quickbooks_leads: lead,
    lateFees: lateFees.map(withFund),
    payments: paymentsFromAllocations((allocations ?? []) as StoredAllocation[], id),
    approvals: (approvals ?? []).map(approvalView).filter((a: ChargeApprovalView | null): a is ChargeApprovalView => !!a),
  };

  async function managedDetail(caller: string) {
    const { links } = await readItemsBatch({ links: billingLinksSpec(orgId, caller) });
    const owners = await readManagedOwners(orgId, caller, (links ?? []) as OwnLink[]);
    if (!owners.length) return null;
    const { charges: rows } = await readItemsBatch({
      charges: {
        collection: "payment_requests",
        filter: managedDetailFilter(orgId, owners.map((o) => o.memberId), id),
        fields: [...CHARGE_FIELDS, "unit.id"],
        sort: ["date_created"],
        limit: 50,
      },
    });
    const found = splitChargeAndFees((rows ?? []) as any[], id);
    const mine = found.charge ? managedChargeFor(owners, found.charge as { member?: unknown; unit?: unknown }) : null;
    if (!mine) return null;
    // The owner's other homes are not the caller's to see.
    const only = (c: any) => ({ ...c, member: { id: mine.owner.memberId }, unit: { unit_number: mine.unit.number } });
    return {
      charge: only(found.charge),
      lateFees: found.lateFees.filter((f: any) => managedChargeFor([mine.owner], f)?.unit.id === mine.unit.id).map(only),
      owner: forOwner(mine),
    };
  }
});
