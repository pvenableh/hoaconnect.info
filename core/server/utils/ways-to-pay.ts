/**
 * The specs and the answer for one household's ways to pay
 * (docs/spec-payment-options.md §5). Callers add `waysSpecs` to the batch they
 * already make, so a bill page reads its charges once. Flag off: no spec, so no
 * new field or collection is ever named.
 */
import type { H3Event } from "h3";
import { countsInBalance, creditRowsFor } from "#core/shared/quickbooks/owner-view";
import { unappliedCredit } from "#core/shared/funds/balances";
import { asApplyOrder, creditCoverage } from "#core/shared/funds/allocate";
import { isCurrentLink } from "#core/shared/members/residency";
import { managedChargeFor, type OwnLink } from "#core/shared/billing/managed";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { householdWays } from "#core/shared/payments/household";
import { toAllocCharge } from "#core/server/utils/allocations";
import { readBatchWithLead } from "#core/server/utils/quickbooks";
import { billingLinksSpec, readManagedOwners } from "#core/server/utils/managed-billing";
import { ORG_PAYMENT_FIELDS, PAY_TO_FIELDS, requirePaymentOptions } from "./payment-settings";

export const NOTICE_FIELDS = ["id", "member", "unit", "pay_to", "method", "amount", "sent_on", "reference", "status", "date_created"];

export function waysSpecs(orgId: string, member: Record<string, unknown>) {
  const mine = { organization: { _eq: orgId } };
  return {
    waysOrg: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ORG_PAYMENT_FIELDS, limit: 1 },
    waysPayTo: { collection: "pay_to_accounts", filter: mine, fields: PAY_TO_FIELDS, sort: ["sort", "date_created"], limit: -1 },
    waysFunds: { collection: "finance_funds", filter: { ...mine, status: { _neq: "closed" } }, fields: ["id", "name", "kind", "pay_to", "status"], sort: ["sort", "name"], limit: -1 },
    waysNotices: { collection: "payment_notices", filter: { ...mine, member, status: { _eq: "open" } }, fields: NOTICE_FIELDS, sort: ["-date_created"], limit: 50 },
    waysBalances: { collection: "external_ledger", filter: { ...mine, member, kind: { _eq: "balance" } }, fields: ["unit_number", "day", "amount"], sort: ["-day"], limit: 50 },
  };
}

/** A notice as its household sees it. */
export const noticeView = (n: any) => ({
  id: String(n.id),
  payToId: n.pay_to ? String(n.pay_to.id ?? n.pay_to) : null,
  method: String(n.method),
  amount: Number(n.amount) || 0,
  sent_on: String(n.sent_on).slice(0, 10),
  reference: n.reference ?? null,
});

export type NoticeView = ReturnType<typeof noticeView>;

/** The member asking: flag, session, membership and the payments module. */
export async function waysMember(event: H3Event, orgId: string) {
  requirePaymentOptions();
  const { userId } = await requireAuthenticatedUser(event);
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (!memberId) throw createError({ statusCode: 403, message: "No member record for this community." });
  return { orgId, userId: String(userId), memberId: String(memberId) };
}

const CHARGE_FIELDS = ["id", "title", "status", "request_type", "source", "source_id", "amount", "amount_paid", "due_date", "fund", "unit.id", "unit.unit_number", "metadata", "member"];
const OPEN = new Set(["active", "overdue", "partially_paid"]);
const unitLabel = (n: unknown) => {
  const s = String(n ?? "").trim();
  return !s ? "Unit" : /^unit\b/i.test(s) ? s : `Unit ${s}`;
};

/**
 * One household's ways to pay: the caller's own, or with `payer` the owner
 * whose homes they are billed for (core/shared/billing/managed.ts). A
 * representative sees the owner's open charges on those homes, never the
 * owner's notices.
 */
export async function readHousehold(orgId: string, callerId: string, payer?: string | null) {
  let owner: Awaited<ReturnType<typeof readManagedOwners>>[number] | null = null;
  if (payer && payer !== callerId) {
    const { links } = await readItemsBatch({ links: billingLinksSpec(orgId, callerId) });
    const owners = await readManagedOwners(orgId, callerId, (links ?? []) as OwnLink[]);
    owner = owners.find((o) => o.memberId === payer) ?? null;
    if (!owner) throw createError({ statusCode: 403, message: "You don't pay this owner's bills." });
  }
  const target = owner ? owner.memberId : callerId;
  const member = { _eq: target };
  const mine = { organization: { _eq: orgId }, member };

  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      charges: { collection: "payment_requests", filter: { _and: [{ organization: { _eq: orgId } }, { member }, { status: { _neq: "draft" } }] }, fields: CHARGE_FIELDS, limit: 500 },
      allocations: { collection: "payment_allocations", filter: { ...mine, payment_request: { _null: true } }, fields: ["member", "payment_request", "amount", "refund_ref", "kind"], limit: 2000 },
      pending: { collection: "payment_transactions", filter: { ...mine, status: { _eq: "pending" } }, fields: [...PENDING_TX_FIELDS, "id", "amount", "convenience_fee"], limit: 200 },
      units: { collection: "hoa_member_units", filter: { member_id: { id: member } }, fields: ["unit_id.id", "unit_id.unit_number", "is_primary_unit", "end_date"], limit: 100 },
      ...waysSpecs(orgId, member),
    },
    orgId,
  );
  const org = (read.waysOrg?.[0] ?? {}) as Record<string, any>;
  const rows = (read.charges ?? []) as any[];
  const order = asApplyOrder(org.allocation_order);
  const held = unappliedCredit(creditRowsFor(lead, (read.allocations ?? []) as any[])).get(target) ?? 0;
  const covers = held > 0 && !lead ? creditCoverage(held, rows.filter((c) => OPEN.has(String(c.status))).map(toAllocCharge), order) : new Map<string, number>();
  const links = ((read.units ?? []) as any[]).filter((l) => l.unit_id && isCurrentLink(l, new Date()));
  const units = owner
    ? owner.units.map((u) => ({ id: u.id, label: unitLabel(u.number), home: false }))
    : links.map((l) => ({ id: String(l.unit_id?.id ?? l.unit_id), label: unitLabel(l.unit_id?.unit_number), home: l.is_primary_unit === true }));
  const counted = rows.filter((c) => countsInBalance(lead, c));
  const notices = owner ? [] : ((read.waysNotices ?? []) as any[]);
  const billUrl = `/${org.slug ?? ""}/payments`;
  const ways = householdWays(
    {
      org,
      payTo: read.waysPayTo ?? [],
      funds: read.waysFunds ?? [],
      charges: owner ? counted.filter((c) => managedChargeFor([owner!], c)) : counted,
      onTheirWay: chargesOnTheirWay((read.pending ?? []) as any[], rows),
      covers,
      order,
      units,
      notices,
      balances: owner ? [] : (read.waysBalances ?? []),
    },
    { today: new Date().toISOString().slice(0, 10), billUrl, onlineUrl: lead ? null : billUrl },
  );
  return { ways, notices: notices.map(noticeView), org, units, lead };
}
