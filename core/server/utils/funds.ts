/**
 * Funds, server side (docs/spec-funds.md §3, §4): the one read of a community's
 * fund rows, the lazy seed, the fund a write lands in, who is asking, and the
 * bodies the settings routes take.
 *
 * No Directus policy covers the fund collections: every read and write is a
 * route on the app token, and every read here carries the org filter.
 */
import type { H3Event } from "h3";
import { createItems, deleteItem, readItems } from "@directus/sdk";
import { z } from "zod";
import { orgGateOf } from "./addons";
import { isStripeLiveMode } from "./stripe";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { isCountedMoney } from "#core/shared/money/summary";
import { gateOn } from "#core/server/utils/addons";
import { operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { loanMoneyRows, loanMoneySpec, type LoanMoneyRow } from "#core/shared/loans/money";
import { coveredFeeTxSpec, coveredFeesFromRows, type CoveredFeeEntry } from "#core/shared/reporting/covered-fees";

export const FUND_KINDS = ["operating", "reserve", "special_assessment", "other"] as const;
export type FundKind = (typeof FUND_KINDS)[number];

export const FUND_FIELDS = [
  "id", "organization", "name", "kind", "status", "opening_balance", "opening_balance_date",
  "owner_visible", "purpose", "target_amount", "project", "sort", "closed_at", "closed_by",
  "date_created", "date_updated", "accounting_class",
] as const;

/** Which funds show per-row detail to an owner (Q1): reserves stay board-only. */
export const OWNER_DETAIL_KINDS: readonly string[] = ["operating", "special_assessment"];

const refuse = (statusCode: number, message: string) => createError({ statusCode, message });
const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as any).id ?? "") || null : String(v));

/** Directus sends decimals as text; the routes answer numbers. */
export const fundMoney = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** A fund row with its decimals as numbers. */
export function fundOut<T extends Record<string, any>>(f: T) {
  return { ...f, opening_balance: fundMoney(f.opening_balance) ?? 0, target_amount: fundMoney(f.target_amount) };
}

export interface FundRows {
  funds: any[];
  allocations: any[];
  expenses: any[];
  transfers: any[];
  /** Online payment fees the community covered (D-4): pass to `fundBalances`. Empty when narrowed to a fund other than Operating. */
  coveredFees: CoveredFeeEntry[];
  /** Bank loan money: pass to `fundBalances`, `dueToFunds` and `dueBetweenFunds`. Never narrowed to one fund. */
  loans: LoanMoneyRow[];
  [extra: string]: any[];
}

/**
 * The community's fund rows in one `readItemsBatch`: the funds, their
 * allocations, paid expenses and done transfers (four collections, one round
 * trip), and any `extra` specs riding along (the memberships, an open-charge
 * probe). With `fundId` the three row sets narrow to that fund (a null expense
 * fund reads as Operating, so Operating's expenses include those).
 *
 * It also reads the counted online payments (`coveredFeeTxSpec`, the read
 * Finances takes) and returns their covered fees as `coveredFees`, Operating's
 * money out (docs/spec-payout-clarity.md D-4): one place, so every reader of
 * fund balances gets them. `fees: false` skips that read for a caller that
 * computes no balance.
 */
export async function readFundRows(
  orgId: string,
  opts: { fundId?: string; operating?: boolean; fees?: boolean; extra?: Record<string, any> } = {}
): Promise<FundRows> {
  const org = { organization: { _eq: orgId } };
  const f = opts.fundId;
  const expenseFund = f
    ? opts.operating
      ? { _or: [{ fund: { _eq: f } }, { fund: { _null: true } }] }
      : { fund: { _eq: f } }
    : {};
  const specs: Record<string, any> = {
    funds: { collection: "finance_funds", fields: [...FUND_FIELDS], filter: org, sort: ["sort", "name"], limit: -1 },
    allocations: {
      collection: "payment_allocations",
      // `transaction.method`: credit memos are not money in (isCreditMemo, D-28).
      fields: ["id", "fund", "member.id", "member.first_name", "member.last_name", "payment_request", "kind", "amount", "date", "transaction.method", "transaction.status", "transaction.livemode"],
      filter: { ...org, ...(f ? { fund: { _eq: f } } : {}) },
      sort: ["-date"],
      limit: -1,
    },
    expenses: {
      collection: "payment_expenses",
      fields: ["id", "fund", "title", "vendor", "status", "amount", "paid_date", "expense_date"],
      filter: { ...org, status: { _eq: "paid" }, ...expenseFund },
      sort: ["-paid_date"],
      limit: -1,
    },
    transfers: {
      collection: "fund_transfers",
      fields: ["id", "from_fund", "to_fund", "amount", "status", "date", "reason", "kind"],
      filter: { ...org, status: { _eq: "done" }, ...(f ? { _or: [{ from_fund: { _eq: f } }, { to_fund: { _eq: f } }] } : {}) },
      sort: ["-date"],
      limit: -1,
    },
    // The community's Stripe mode: allocations pass `isCountedMoney` below (spec-one-set-of-books I3).
    modeOrg: { collection: "hoa_organizations", fields: ["id", "payments_test_mode", "books_start_date"], filter: { id: { _eq: orgId } }, limit: 1 },
    loanEntries: loanMoneySpec(orgId),
    ...(opts.fees !== false && (!f || opts.operating) ? { coveredFeeTx: coveredFeeTxSpec(orgId) } : {}),
    ...(opts.extra ?? {}),
  };
  const read = (await readItemsBatch(specs as any)) as FundRows;
  read.coveredFees = coveredFeesFromRows(read.coveredFeeTx);
  read.loans = loanMoneyRows(read.loanEntries, (read as any).modeOrg?.[0]?.books_start_date);
  // Pending, failed and other-mode rows book nothing: the rule collected and income share.
  const mode = modeOfOrg(((read as any).modeOrg ?? [])[0] ?? null, isStripeLiveMode());
  read.allocations = (read.allocations ?? []).filter((a: any) => isCountedMoney(a, mode));
  return read;
}

type FundsClient = { request: (cmd: any) => Promise<any> };

const readFunds = async (directus: FundsClient, orgId: string): Promise<any[]> =>
  ((await directus.request(
    readItems("finance_funds" as never, { filter: { organization: { _eq: orgId } } as never, fields: [...FUND_FIELDS] as never, sort: ["sort", "name"] as never, limit: -1 })
  )) ?? []) as any[];

/**
 * The community's funds with Operating present: the one way to get or make
 * Operating (the funds routes, the allocation writers, transfers). Seeds from
 * nothing: a community with no funds gets Operating and Reserve; one that has
 * funds but no Operating gets Operating only. Opening balances start at 0 and
 * are set in Setup › Funds (the org's own opening-balance fields are not read,
 * Q10). Pass the fund rows already read to save the read, and a client when
 * the caller has one (the webhook).
 *
 * Two callers seeding at once could each create Operating. After a create the
 * funds are read again; `operatingFundOf` picks the same winner for every
 * caller, and a row this call created that lost is deleted (a fund already
 * referenced cannot be: RESTRICT keeps it, and every reader still agrees on
 * the winner).
 */
export async function ensureFunds(orgId: string, existing?: any[], client?: FundsClient): Promise<any[]> {
  const directus = client ?? getTypedDirectus();
  const funds = existing ?? (await readFunds(directus, orgId));
  if (operatingFundOf(funds as FundRow[])) return funds;

  const rows: Record<string, unknown>[] = [
    { organization: orgId, name: "Operating", kind: "operating", status: "active", owner_visible: true, sort: 0, opening_balance: 0 },
  ];
  if (!funds.length) rows.push({ organization: orgId, name: "Reserve", kind: "reserve", status: "active", owner_visible: true, sort: 1, opening_balance: 0 });
  const made = await directus.request(createItems("finance_funds" as never, rows as never, { fields: [...FUND_FIELDS] } as never));
  const created = (Array.isArray(made) ? made : made ? [made] : []) as any[];

  // Did another request seed at the same moment?
  const after = await readFunds(directus, orgId).catch(() => null);
  if (!Array.isArray(after) || !after.length) return [...created, ...funds];
  const winner = operatingFundOf(after as FundRow[]);
  const lost = created.filter((c) => {
    if (c?.id == null) return false;
    if (c.kind === "operating") return c.id !== winner;
    // A second "Reserve" seeded beside an older one.
    return after.some((o) => o.id !== c.id && o.kind === c.kind && o.name === c.name && String(o.date_created ?? "") < String(c.date_created ?? "~"));
  });
  const gone = new Set<string>();
  for (const c of lost) {
    try {
      await directus.request(deleteItem("finance_funds" as never, c.id as never));
      gone.add(String(c.id));
    } catch (e) {
      console.warn(`[funds] duplicate ${c.kind} fund ${c.id} for ${orgId} not removed:`, e);
    }
  }
  return after.filter((f) => !gone.has(String(f.id)));
}

/** The id of the community's operating fund, seeding it when missing (ensureFunds). */
export async function operatingFundId(orgId: string, client?: FundsClient): Promise<string> {
  const id = operatingFundOf((await ensureFunds(orgId, undefined, client)) as FundRow[]);
  if (!id) throw new Error(`no operating fund for ${orgId}`);
  return id;
}

/**
 * The fund a write lands in (a charge, a schedule, an expense): Operating when
 * `fundId` is null, else that fund. 400 when it is closed or another
 * community's; the same answer for a fund that does not exist, so nothing
 * leaks about other communities. Pass the fund rows already read to save the read.
 */
export async function resolveFund(orgId: string, fundId: string | null | undefined, existing?: any[], fundsOn = true): Promise<any> {
  const funds = await ensureFunds(orgId, existing);
  if (fundId == null || fundId === "") return funds.find((f) => f.id === operatingFundOf(funds as FundRow[]))!;
  const fund = funds.find((f) => f.id === fundId && (idOf(f.organization) ?? orgId) === orgId);
  if (!fund) throw refuse(400, "That fund isn't in this community.");
  if (fund.status === "closed") throw refuse(400, `The ${fund.name} fund is closed.`);
  // Below Track funds are hidden: money lands in Operating only (docs/spec-finance-levels.md Q6).
  if (!fundsOn && fund.id !== operatingFundOf(funds as FundRow[])) throw refuse(400, "Funds are off for this community, so money goes to Operating.");
  return fund;
}

/**
 * Whether the community's level includes funds (and its toggle is not off),
 * from the org gate row the route batched or one read kept for the request.
 * Pass it to `resolveFund` so a write naming a non-operating fund is refused
 * below Track.
 */
export async function fundsOnFor(event: H3Event, orgId: string): Promise<boolean> {
  const org = await orgGateOf(event, orgId);
  return gateOn(org, "funds");
}

/** What the caller may see of a community's funds (spec §3). */
export type FundsView = "books" | "names" | "owner";

export interface FundsViewer {
  userId: string;
  isAdmin: boolean;
  canRead: boolean;
  canEnter: boolean;
  view: FundsView;
}

/**
 * The caller's view from the memberships a route already read
 * (`orgMembersSpec`): books for an admin or a board seat (money:read), names
 * only for a manager with money:enter, owner for any other active member;
 * 403 for everyone else.
 */
export async function fundsViewerFrom(event: H3Event, members: readonly any[], orgId: string): Promise<FundsViewer> {
  const seats = seatsOfMembers(members, orgId);
  const access = await moneyAccessFrom(event, members, seats);
  const active = members.some((m) => m?.status === "active" && String(idOf(m.user) ?? "") === access.userId);
  const view: FundsView | null = access.canRead ? "books" : access.canEnter ? "names" : active ? "owner" : null;
  if (!view) throw refuse(403, "Members of this community only.");
  return { userId: access.userId, isAdmin: access.isAdmin, canRead: access.canRead, canEnter: access.canEnter, view };
}

export function requireFundsAdmin(viewer: FundsViewer, doing: string): void {
  if (!viewer.isAdmin) throw refuse(403, `${doing} is for admins.`);
}

/** The query's orgId: 401 first, then 400. */
export async function fundsOrgId(event: H3Event, given: unknown): Promise<string> {
  await requireUserSession(event);
  const orgId = String(given ?? "");
  if (!orgId) throw refuse(400, "orgId is required");
  return orgId;
}

// ── Bodies ──────────────────────────────────────────────────────────────────

const orgId = z.string().min(1, "orgId is required");
const id = z.string().uuid("That isn't a valid id.");
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const amount = z.number({ message: "Use a number." }).finite().min(-100_000_000).max(100_000_000);
const day = z.string().date().nullable().optional();

const fundFields = {
  name: z.string().trim().min(1, "Give the fund a name.").max(80, "Keep the name to 80 characters."),
  purpose: text(500),
  target_amount: z.number({ message: "Use a number." }).finite().positive("A target is over zero.").max(100_000_000).nullable().optional(),
  project: id.nullable().optional(),
  owner_visible: z.boolean().optional(),
  opening_balance: amount.optional(),
  opening_balance_date: day,
  sort: z.number().int().min(0).max(10_000).nullable().optional(),
  /** The fund's class in the bookkeeper's books; blank means the fund's name (D-50). */
  accounting_class: z.string().trim().max(100, "Keep the class name to 100 characters.").nullable().optional(),
};

/** Reserve tags (docs/plan-payment-options.md §3.7); written only with PAYMENT_OPTIONS=1 (the PATCH route). */
const ruleFields = { sirs: z.boolean(), shares_operating_account: z.boolean() };

/** POST /api/org/funds. Operating is the system's: one per community, made by ensureFunds. */
export const createFundBody = z
  .object({
    orgId,
    fund: z.object({ ...fundFields, kind: z.enum(["reserve", "special_assessment", "other"], { message: "Pick reserve, special assessment or other." }) }).strict(),
  })
  .strict();

/** PATCH /api/org/funds/[id]. The kind never changes; `status` may only go to `closed`. */
export const patchFundBody = z
  .object({
    orgId,
    fund: z
      .object({ ...fundFields, ...ruleFields, status: z.literal("closed", { message: "A fund can only be closed here." }) })
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length > 0, "Nothing to change."),
  })
  .strict();

export const fundsBodyError = (parsed: { error?: { issues: Array<{ message: string }> } | null }) =>
  refuse(400, parsed.error?.issues[0]?.message ?? "Check the form.");

/** A name already used by another active fund (case-insensitive). */
export const fundNameTaken = (funds: readonly any[], name: string, exceptId?: string): boolean =>
  funds.some((f) => f.id !== exceptId && (f.status ?? "active") === "active" && String(f.name).trim().toLowerCase() === name.trim().toLowerCase());
