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
import type { WaysToPay } from "#core/shared/payments/ways";
import { waysMergeValue } from "#core/shared/payments/ways-email";
import { paymentOptionsOn } from "./payment-options";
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
 * owner's notices. `charge` is the charge whose page asks.
 */
export async function readHousehold(orgId: string, callerId: string, payer?: string | null, charge?: string | null) {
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
    { today: new Date().toISOString().slice(0, 10), billUrl, onlineUrl: lead ? null : billUrl, charge },
  );
  return { ways, notices: notices.map(noticeView), org, units, lead };
}

export interface WaysHousehold {
  memberId: string;
  /** The charges a message names; without them, every open one (or what is due, with `due`). */
  chargeIds?: readonly string[];
}

export interface WaysForOpts {
  /** The online way for a household, absolute: its pay link, else null for the bill page. */
  onlineUrlOf?: (memberId: string) => string | null | undefined;
  /** The app's address, for the bill page's link in an email or on paper. */
  appUrl?: string;
  due?: boolean;
  today?: string;
}

/**
 * The ways to pay of many households in one batch, for emails and documents
 * (docs/spec-payment-options.md §8). Empty while the flag is off. Every surface
 * takes its result; none builds its own words.
 */
export async function waysFor(orgId: string, households: readonly WaysHousehold[], opts: WaysForOpts = {}): Promise<Map<string, WaysToPay>> {
  const out = new Map<string, WaysToPay>();
  const ids = [...new Set(households.map((h) => h.memberId))];
  if (!paymentOptionsOn() || !ids.length) return out;
  const member = { _in: ids };
  const mine = { organization: { _eq: orgId }, member };
  const { waysNotices: _notices, ...specs } = waysSpecs(orgId, member);
  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      ...specs,
      charges: { collection: "payment_requests", filter: { _and: [{ organization: { _eq: orgId } }, { member }, { status: { _in: [...OPEN] } }] }, fields: CHARGE_FIELDS, limit: -1 },
      allocations: { collection: "payment_allocations", filter: { ...mine, payment_request: { _null: true } }, fields: ["member", "payment_request", "amount", "refund_ref", "kind"], limit: -1 },
      pending: { collection: "payment_transactions", filter: { ...mine, status: { _eq: "pending" } }, fields: [...PENDING_TX_FIELDS, "member", "id", "amount", "convenience_fee"], limit: -1 },
      units: { collection: "hoa_member_units", filter: { member_id: { id: member } }, fields: ["member_id", "unit_id.id", "unit_id.unit_number", "is_primary_unit", "end_date"], limit: -1 },
      waysBalances: { ...specs.waysBalances, fields: [...specs.waysBalances.fields, "member"], limit: -1 },
    },
    orgId,
  );
  const org = (read.waysOrg?.[0] ?? null) as Record<string, any> | null;
  if (!org) return out;
  const idOf = (v: any) => String(v?.id ?? v);
  const of = (rows: unknown, id: string, key = "member") => ((rows ?? []) as any[]).filter((r) => r[key] != null && idOf(r[key]) === id);
  const order = asApplyOrder(org.allocation_order);
  const credit = unappliedCredit(creditRowsFor(lead, (read.allocations ?? []) as any[]));
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const billUrl = `${opts.appUrl ?? ""}/${org.slug ?? ""}/payments`;
  for (const h of households) {
    const rows = of(read.charges, h.memberId);
    const held = lead ? 0 : (credit.get(h.memberId) ?? 0);
    const links = of(read.units, h.memberId, "member_id").filter((l) => l.unit_id && isCurrentLink(l, new Date()));
    const ways = householdWays(
      {
        org,
        payTo: read.waysPayTo ?? [],
        funds: read.waysFunds ?? [],
        charges: rows.filter((c) => countsInBalance(lead, c)),
        onTheirWay: chargesOnTheirWay(of(read.pending, h.memberId), rows),
        covers: held > 0 ? creditCoverage(held, rows.map(toAllocCharge), order) : undefined,
        order,
        units: links.map((l) => ({ id: idOf(l.unit_id), label: unitLabel(l.unit_id?.unit_number), home: l.is_primary_unit === true })),
        balances: of(read.waysBalances, h.memberId),
      },
      { today, billUrl, onlineUrl: lead ? null : (opts.onlineUrlOf?.(h.memberId) ?? billUrl), include: h.chargeIds ?? (opts.due ? "due" : "open") },
    );
    out.set(h.memberId, ways);
  }
  return out;
}

/** The ways for the household billed for these charges; null when they belong to more than one. */
export async function waysForCharges(orgId: string, chargeIds: readonly string[], opts: WaysForOpts = {}): Promise<WaysToPay | null> {
  if (!paymentOptionsOn() || !chargeIds.length) return null;
  const { named } = await readItemsBatch({
    named: { collection: "payment_requests", filter: { organization: { _eq: orgId }, id: { _in: [...chargeIds] } }, fields: ["member"], limit: -1 },
  });
  const members = [...new Set(((named ?? []) as any[]).map((r) => String(r.member?.id ?? r.member)))];
  if (members.length !== 1) return null;
  return (await waysFor(orgId, [{ memberId: members[0]!, chargeIds }], opts)).get(members[0]!) ?? null;
}

/**
 * Each recipient with `ways_to_pay` for the merge field; unchanged while the
 * flag is off, and blank for someone who owes nothing.
 */
export async function withWaysToPay<T extends { id?: unknown }>(orgId: string, members: T[], appUrl?: string): Promise<T[]> {
  if (!paymentOptionsOn() || !members.length) return members;
  try {
    const ways = await waysFor(orgId, members.map((m) => ({ memberId: String(m.id) })), { appUrl });
    return members.map((m) => ({ ...m, ways_to_pay: waysMergeValue(ways.get(String(m.id))) }));
  } catch (e: any) {
    // A message still goes out; the field reads blank.
    console.warn("[ways-to-pay] merge field not read", e?.message ?? String(e));
    return members;
  }
}
