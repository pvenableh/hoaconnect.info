/**
 * The reads and writes behind changing setup and the CSV routes
 * (docs/spec-payment-options.md §6.5, §6.6): the households as our books and
 * the other system say them on a day.
 */
import { unappliedCredit } from "#core/shared/funds/balances";
import { isCurrentLink } from "#core/shared/members/residency";
import { cents } from "#core/shared/money/charge-corrections";
import { planSetupChange, type ChangeHousehold, type SetupChangePlan } from "#core/shared/payments/change-setup";
import { paymentOptionsOf, setupOf, type PaymentSetup } from "#core/shared/payments/options";
import type { PaymentContext } from "./payment-settings";

export const SETUPS: readonly PaymentSetup[] = ["hoa_connect", "quickbooks_app_bills", "quickbooks_bookkeeper_bills", "other_system"];
const OPEN = ["active", "overdue", "partially_paid"];
const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : String(v));

/** Units and who is billed for each: the current owner, primary first. */
export function householdRows(links: any[], now = new Date()) {
  const byUnit = new Map<string, any>();
  const rank = (l: any) => (l.member_type === "owner" || l.member_type == null ? 0 : 2) + (l.is_primary_unit ? 0 : 1);
  for (const l of links) {
    if (l.status === "archived" || !l.unit_id || !l.member_id || !isCurrentLink(l, now)) continue;
    const unit = String(l.unit_id.id ?? l.unit_id);
    const held = byUnit.get(unit);
    if (!held || rank(l) < rank(held)) byUnit.set(unit, l);
  }
  return [...byUnit.entries()]
    .map(([unitId, l]) => ({
      unitId,
      unitNumber: String(l.unit_id.unit_number ?? ""),
      memberId: String(l.member_id.id ?? l.member_id),
      name: [l.member_id.first_name, l.member_id.last_name].filter(Boolean).join(" "),
    }))
    .sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, "en-US", { numeric: true }));
}

export const linkSpec = (orgId: string) => ({
  collection: "hoa_member_units",
  filter: { unit_id: { organization: { _eq: orgId } } },
  fields: ["member_id.id", "member_id.first_name", "member_id.last_name", "unit_id.id", "unit_id.unit_number", "start_date", "end_date", "is_primary_unit", "member_type", "status"],
  limit: -1,
});

/** A QuickBooks link that is not frozen; none before its schema. */
async function quickbooksLinked(orgId: string): Promise<boolean> {
  try {
    const { link } = await readItemsBatch({ link: { collection: "quickbooks_links", filter: { organization: { _eq: orgId }, status: { _neq: "frozen" } }, fields: ["id"], limit: 1 } });
    return !!link?.length;
  } catch {
    return false;
  }
}

export interface ChangeRequest {
  to: PaymentSetup;
  start: string;
  confirmed?: Record<string, number>;
  today?: string;
}

/** The plan as it stands now; writes nothing. */
export async function readChangePlan(ctx: PaymentContext, req: ChangeRequest): Promise<SetupChangePlan & { links: any[] }> {
  const orgId = ctx.orgId;
  const mine = { organization: { _eq: orgId } };
  const from = setupOf(ctx.org).setup;
  const read = await readItemsBatch({
    links: linkSpec(orgId),
    charges: {
      collection: "payment_requests",
      filter: { _and: [mine, { status: { _in: OPEN } }] },
      fields: ["member", "unit", "amount", "amount_paid", "due_date"],
      limit: -1,
    },
    credit: { collection: "payment_allocations", filter: { ...mine, payment_request: { _null: true } }, fields: ["member", "payment_request", "amount", "refund_ref"], limit: -1 },
    autopay: { collection: "payment_methods", filter: { ...mine, is_autopay: { _eq: true }, status: { _eq: "active" } }, fields: ["id"], limit: -1 },
    ...(from === "other_system"
      ? { external: { collection: "external_ledger", filter: { ...mine, kind: { _eq: "balance" }, day: { _lt: req.start } }, fields: ["unit", "day", "amount"], sort: ["-day"], limit: -1 } }
      : {}),
  });
  const rows = householdRows(read.links ?? []);
  const credit = unappliedCredit((read.credit ?? []) as any[]);
  // The latest figure per unit from the system that led.
  const theirs = new Map<string, number>();
  for (const r of ((read as Record<string, any[]>).external ?? []) as any[]) {
    const unit = idOf(r.unit);
    if (unit && !theirs.has(unit)) theirs.set(unit, cents(r.amount));
  }
  const first = new Map<string, string>();
  for (const h of rows) if (!first.has(h.memberId)) first.set(h.memberId, h.unitId);
  const owed = new Map<string, number>();
  for (const c of (read.charges ?? []) as any[]) {
    // Only what was due before the start: nothing dated from it on is part of the old books.
    if (c.due_date && String(c.due_date).slice(0, 10) >= req.start) continue;
    const member = idOf(c.member);
    const unit = idOf(c.unit) ?? (member ? first.get(member) : null);
    const key = `${member}:${unit}`;
    owed.set(key, (owed.get(key) ?? 0) + Math.max(0, cents(c.amount) - cents(c.amount_paid)));
  }
  const households: ChangeHousehold[] = rows.map((h) => ({
    memberId: h.memberId,
    unitId: h.unitId,
    label: h.unitNumber ? `Unit ${h.unitNumber}` : "Unit",
    name: h.name,
    // Held credit comes off the household's first home.
    oursCents: (owed.get(`${h.memberId}:${h.unitId}`) ?? 0) - (first.get(h.memberId) === h.unitId ? (credit.get(h.memberId) ?? 0) : 0),
    theirsCents: theirs.get(h.unitId) ?? null,
  }));
  const plan = planSetupChange({
    from,
    to: req.to,
    start: req.start,
    today: req.today ?? new Date().toISOString().slice(0, 10),
    households,
    confirmed: req.confirmed,
    quickbooksLinked: await quickbooksLinked(orgId),
    activeAutopay: (read.autopay ?? []).length,
    methods: paymentOptionsOf(ctx.org).methods,
  });
  return { ...plan, links: read.links ?? [] };
}
