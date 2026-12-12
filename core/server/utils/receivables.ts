/**
 * Receivables reads (docs/spec-receivables.md §3, §4, build step 8): what the
 * four workspace reads share. Each route is one `readItemsBatch` made of
 * `receivablesSpecs` plus its own rows, so Directus is asked once whatever the
 * route needs: the community's memberships (who may read, and names), its fund
 * rows, and its organization row (the module gate and the apply order).
 *
 * No Directus policy covers these collections; every read is on the app token
 * and carries the org filter. Nothing is returned until the caller's role is
 * known, and the role is decided before the module check, so a refused caller
 * never learns whether the community has the workspace on.
 *
 * Fields the instance may not have yet (`method`, `reference`, `received_on`,
 * `deposit`, `recorded_by` on `payment_transactions`, and `payment_deposits`
 * itself) are asked for only when RECEIVABLES_FIELDS=1 (receivablesFieldsOn):
 * Directus refuses a REST read naming a field it does not know (403
 * FORBIDDEN), and `readItemsBatch` falls back to REST whenever its schema map
 * is not loaded yet or GraphQL refuses the query, so a route that named them
 * would fail before `pnpm create:receivables` is applied. Until then those
 * fields read null.
 */
import type { H3Event } from "h3";
import { fullName } from "#core/shared/members/display-name";
import { operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { isCalendarDay } from "#core/shared/receivables/record";
import { ORG_GATE_FIELDS, ORG_GATE_KEY } from "./addons";
import type { ReadSpec } from "./directus-graphql";
import type { ReceivablesAccess } from "./billing-access";

const refuse = (statusCode: number, message: string) => createError({ statusCode, message });

export const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v) || null;

/** Charges still owed. */
export const OPEN_CHARGE_STATUSES = ["active", "overdue", "partially_paid"] as const;

export const CHARGE_FIELDS = [
  "id", "title", "description", "status", "request_type", "source", "amount", "amount_paid", "amount_remaining", "due_date", "date_created", "paid_at",
  "member.id", "member.first_name", "member.last_name", "unit.id", "unit.unit_number", "fund.id",
] as const;

/** A query value as a trimmed string, or null. */
export const queryText = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** An id in the query: a short word of letters, digits, dashes. Anything else is a 400, never a filter. */
export function queryId(v: unknown, label: string): string | null {
  const s = queryText(v);
  if (s == null) return null;
  if (!/^[\w-]{1,64}$/.test(s)) throw refuse(400, `${label} is not a valid id.`);
  return s;
}

/** A query day (YYYY-MM-DD), or null when absent; 400 when it is not a real day. */
export function queryDay(v: unknown, label: string): string | null {
  const s = queryText(v);
  if (s == null) return null;
  if (!isCalendarDay(s)) throw refuse(400, `${label} must be a day, like 2026-12-04.`);
  return s;
}

/** The query's orgId and the caller: 401 first, then 400. */
export async function receivablesOrgId(event: H3Event): Promise<{ orgId: string; userId: string }> {
  const session = await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "").trim();
  if (!orgId) throw refuse(400, "orgId is required");
  return { orgId, userId: String(session?.user?.id ?? "") };
}

/**
 * The specs every read carries: memberships (seats, names), the funds, and the
 * organization row (module gate plus the apply order, under the gate's own key
 * so `rememberOrgGate` keeps it and no second read is made).
 */
export function receivablesSpecs(orgId: string): Record<string, ReadSpec> {
  return {
    members: orgMembersSpec(orgId),
    funds: {
      collection: "finance_funds",
      fields: ["id", "name", "kind", "status", "date_created"],
      filter: { organization: { _eq: orgId } },
      sort: ["sort", "name"],
      limit: -1,
    },
    [ORG_GATE_KEY]: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: [...ORG_GATE_FIELDS, "allocation_order"],
      limit: 1,
    },
  };
}

export interface ReceivablesViewer {
  access: ReceivablesAccess;
  /** Set when the caller cannot read every household: the one membership they may see. */
  ownMemberId: string | null;
}

/**
 * Who is asking, from the rows the route's batch read, then the module check.
 * `owner: true` (the statement) lets an active member through to their own
 * rows when they do not hold receivables read; every other route 403s them.
 */
export async function receivablesViewer(
  event: H3Event,
  orgId: string,
  read: Record<string, any[]>,
  opts: { owner?: boolean } = {}
): Promise<ReceivablesViewer> {
  rememberOrgGate(event, orgId, read);
  const members = read.members ?? [];
  const seats = seatsOfMembers(members, orgId);
  let access: ReceivablesAccess;
  let ownMemberId: string | null = null;
  if (opts.owner) {
    access = await receivablesAccessFrom(event, members, seats);
    if (!access.canRead) {
      const me = members.find((m) => m?.status === "active" && String(idOf(m.user) ?? "") === access.userId);
      if (!me) throw refuse(403, "Members of this community only.");
      ownMemberId = String(me.id);
    }
  } else {
    access = await requireReceivablesReadFrom(event, members, seats);
  }
  await requireModule(event, orgId, "receivables");
  return { access, ownMemberId };
}

export interface FundContext {
  operatingId: string;
  names: Map<string, string>;
  nameOf: (fundId: string | null | undefined) => string;
}

/** Operating (never written here: a community with no fund rows reads "operating" as its id) and the fund names. */
export function fundContext(funds: readonly any[]): FundContext {
  const operatingId = operatingFundOf(funds as FundRow[]) ?? "operating";
  const names = new Map<string, string>(funds.map((f) => [String(f.id), String(f.name ?? "Fund")]));
  if (!names.has(operatingId)) names.set(operatingId, "Operating");
  return { operatingId, names, nameOf: (id) => names.get(String(id ?? operatingId)) ?? "Fund" };
}

/** A member row's display name. */
export const memberName = (m: unknown): string => fullName(m as any) ?? "Member";

/** Today, UTC, as YYYY-MM-DD. */
export const todayDay = (): string => new Date().toISOString().slice(0, 10);

/** Directus decimals come as text; `cents` reads either. */
export const dollars = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
