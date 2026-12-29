/**
 * The month sheet's routes: their one read, who may type a month, and what is
 * known about each month (docs/spec-finance-dashboard.md §6,
 * docs/spec-finance-year-parts.md §2.3). An admin or the
 * Treasurer (money:bill), then the Financial reports module (the statement is
 * filed there). `month_totals` has no Directus policy: every read and write is
 * a route on the app token, and every read here carries the org filter.
 */
import type { H3Event } from "h3";
import { deleteFiles, updateItem } from "@directus/sdk";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { operatingFundOf } from "#core/shared/funds/balances";
import { gateOn } from "#core/server/utils/addons";
import { recordedMoneyMonths, startMonthFrom } from "#core/shared/reporting/finances";
import { isMonth, monthYear, readMonthLines, type MonthFacts, type MonthTotalsAnswer } from "#core/shared/finance/month-totals";
import { monthsCovered, sharedMonthsOf } from "#core/shared/finance/month-sources";
import { booksStartFrom, booksStartSpecs, pastRowsFilter } from "#core/shared/bank/past-rows";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { buildMonthTotalsEntry, type MonthTotalsEvent } from "#core/shared/ledger/entries";
import { coveredFeesOf, financeAllocations, financeRowSpecs } from "./finance-rows";
import { ORG_GATE_KEY, rememberOrgGate, requireModule } from "./addons";
import { requireMoneyBillFrom } from "./money-access";
import { orgMembersSpec, seatsOfMembers } from "./money-approvals";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** A month's row with its statement, as the sheet and the Finances page read it. */
export const MONTH_TOTAL_FIELDS = ["id", "month", "lines", "closing_balance", "set_aside_at", "statement.id", "statement.title", "statement.status", "statement.audience", "statement.file.id", "statement.file.filesize"] as const;

export interface MonthContext {
  orgId: string;
  userId: string;
  org: Record<string, any> | null;
  startMonth: number;
  today: string;
  /** Open funds as the sheet offers them; Operating's id is null. */
  funds: MonthTotalsAnswer["funds"];
  rows: any[];
  factsOf: (month: string) => MonthFacts;
  bookStart: string | null;
  /** The fiscal years Past Years keeps from bank statements. */
  statementYears: Set<number>;
}

/** One batch, then who is asking, then the module. */
export async function readMonthContext(event: H3Event, orgId: string): Promise<MonthContext> {
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const org = { organization: { _eq: orgId } };
  const read = (await readItemsBatch({
    members: orgMembersSpec(orgId),
    [ORG_GATE_KEY]: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name", "modules", "feature_locks", "active_addons", "is_demo", "timezone", "fiscal_year_start_month", "month_totals_on", "payments_test_mode"], limit: 1 },
    funds: { collection: "finance_funds", filter: org, fields: ["id", "name", "kind", "status", "owner_visible", "opening_balance_date", "date_created"], limit: -1 },
    // Recorded money as the Finances page counts it, in and out.
    ...financeRowSpecs(orgId),
    ...booksStartSpecs(orgId),
    pastYears: { collection: "past_years", filter: { ...org, source: { _eq: "statements" } }, fields: ["year", "shared_at", "unshared_at", "shared_through"], limit: -1 },
    months: { collection: "month_totals", filter: org, fields: [...MONTH_TOTAL_FIELDS], limit: -1 },
  } as any)) as Record<string, any[]>;
  const row = rememberOrgGate(event, orgId, read) as Record<string, any> | null;
  const { userId } = await requireMoneyBillFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  await requireModule(event, orgId, "financial_reports");

  const startMonth = startMonthFrom(row?.fiscal_year_start_month);
  const funds = (read.funds ?? []) as any[];
  const operating = operatingFundOf(funds as never);
  const others = gateOn(row, "funds") ? funds.filter((f) => f.id !== operating && f.status !== "closed") : [];
  const rows = (read.months ?? []) as any[];
  const { allocations, requestTypes } = financeAllocations((read.allocations ?? []) as any[]);
  const recorded = recordedMoneyMonths({
    allocations,
    requestTypes,
    mode: modeOfOrg(row as never, isStripeLiveMode()),
    expenses: (read.expenses ?? []) as any[],
    coveredFees: coveredFeesOf(read.transactions as any[], { operatingFundId: operating, timeZone: orgTimeZone(row as never) }),
    funds,
  });
  const bookStart = booksStartFrom(read);
  const pastYears = (read.pastYears ?? []) as any[];
  const shared = sharedMonthsOf(pastYears, startMonth, bookStart);
  return {
    orgId,
    userId,
    org: row,
    startMonth,
    today: localIsoDate(orgTimeZone(row as never), new Date()),
    funds: [{ id: null, name: funds.find((f) => f.id === operating)?.name || "Operating" }, ...others.map((f) => ({ id: String(f.id), name: String(f.name || "Fund") }))],
    rows,
    factsOf: (month) => {
      const typedRow = rows.find((r) => r.month === month);
      return {
        typed: !!typedRow && !typedRow.set_aside_at,
        setAside: !!typedRow?.set_aside_at,
        recorded: recorded.has(month),
        shared: shared.has(month),
        beforeStart: !!bookStart && month < bookStart.slice(0, 7),
      };
    },
    bookStart,
    statementYears: new Set(pastYears.map((y) => Number(y.year))),
  };
}

/** The months Past Years has records for: a row dated in one, or a statement covering it. A second request, only with a statements year. */
export async function statementMonthsOf(ctx: MonthContext): Promise<Set<string>> {
  if (!ctx.statementYears.size) return new Set();
  const org = { organization: { _eq: ctx.orgId } };
  const data = (await readItemsBatch({
    rows: { collection: "bank_transactions", fields: ["id", "date"], filter: { _and: [org, { removed_at: { _null: true } }, { pending: { _eq: false } }, pastRowsFilter(ctx.bookStart)] }, limit: -1 },
    imports: { collection: "bank_statement_imports", fields: ["account", "period_start", "period_end", "opening_balance", "closing_balance"], filter: { ...org, state: { _neq: "removed" } }, limit: -1 },
  } as any)) as Record<string, any[]>;
  const months = [
    ...(data.rows ?? []).map((r) => String(r.date).slice(0, 7)),
    // As the Finances route counts them: a statement with both balances.
    ...(data.imports ?? []).filter((i) => i.account && i.period_start && i.period_end && i.opening_balance != null && i.closing_balance != null).flatMap((i) => monthsCovered({ start: String(i.period_start), end: String(i.period_end) })),
  ];
  return new Set(months.filter((m) => ctx.statementYears.has(monthYear(m, ctx.startMonth))));
}

export function monthParam(event: H3Event): string {
  const month = getRouterParam(event, "month");
  if (!isMonth(month)) throw createError({ statusCode: 400, message: "A month looks like 2027-05." });
  return month;
}

/** The reason a change needs; 400 without one. */
export function reasonOf(value: unknown, why: string): string {
  const reason = String(value ?? "").trim();
  if (!reason || reason.length > 300) throw createError({ statusCode: 400, message: reason ? "Keep the reason under 300 characters." : why, data: { reason: "reason_required" } });
  return reason;
}

export const linesOfMonth = (row: any) => readMonthLines(row?.lines) ?? [];

/**
 * The statement's file id when `viewer` may open it: the report's own audience
 * decides (spec §6.5). A withdrawn or missing statement has none.
 */
export function statementFileFor(row: any, viewer: "board" | "owner"): string | null {
  const report = row?.statement && typeof row.statement === "object" ? row.statement : null;
  if (!report || report.status !== "published") return null;
  // Fails closed: anything but exactly `owners` is the board's.
  return viewer === "board" || report.audience === "owners" ? idOf(report.file) : null;
}

/** The months in use, as the Finances reader takes them. */
export const typedMonthsFor = (rows: readonly any[], viewer: "board" | "owner") =>
  rows
    .filter((m) => !m.set_aside_at && isMonth(m.month))
    .map((m) => ({ month: m.month as string, lines: linesOfMonth(m), closingBalance: Number(m.closing_balance) || 0, statement: statementFileFor(m, viewer) }));

/** Whether owners' Finances row shows at the Records level. */
export async function setMonthTotalsOn(ctx: MonthContext, on: boolean): Promise<void> {
  if ((ctx.org?.month_totals_on === true) === on) return;
  await getTypedDirectus().request(updateItem("hoa_organizations" as never, ctx.orgId as never, { month_totals_on: on } as never, { fields: ["id"] } as never));
}

/** A Community Ledger line, the board's only. A failure is logged, never thrown: the month is saved. */
export async function recordMonthEvent(event: H3Event, ctx: Pick<MonthContext, "orgId" | "org">, input: MonthTotalsEvent): Promise<boolean> {
  try {
    const session = await requireUserSession(event);
    await writeAuditEntry(
      buildMonthTotalsEntry({
        organizationId: ctx.orgId,
        organizationName: ctx.org?.name ?? null,
        actor: await ledgerActorFor(ctx.orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
        ...input,
      })
    );
    return true;
  } catch (e) {
    console.error("[month-totals] ledger write failed:", e);
    return false;
  }
}

/** Delete a statement's file nothing names any more. Until it goes it is served to no one. */
export async function dropStatementFile(orgId: string, file: any): Promise<void> {
  const id = idOf(file);
  if (!id) return;
  try {
    await getTypedDirectus().request((deleteFiles as any)([id]));
    await addOrgStorageUsage(orgId, -(Number(file?.filesize) || 0));
  } catch (e: any) {
    console.error("[month-totals] file not deleted:", e?.message ?? e);
  }
}
