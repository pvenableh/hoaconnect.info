/**
 * GET /api/org/money/ledger-statements?orgId=&year=&probe= — the year's statements
 * from the fund ledger (docs/spec-month-close.md §6; package Y.1): the tier's set
 * first, then the other, with the tier read from the jurisdiction rules table.
 *
 * Who: behind FUND_LEDGER=1 and `ledgerScope` (404 otherwise), then the
 * `books_view` grant (an admin always; everyone else by a grant or the §7.3 defaults:
 * every board member, the treasurer, a manager with the billing grant; 403 otherwise). `probe=1` answers `{ on: true, manage }` and
 * reads nothing more: the Finances page asks it before offering the link.
 *
 * Statements are by fund and account only: no member, unit or charge leaves here.
 * Two Directus requests (readItemsBatch): who and what community, then the year's
 * lines with what they need. Read-only.
 */
import { ledgerScope } from "#core/shared/ledger/books/scope";
import { INCOME_ACCOUNT_BY_CHARGE_TYPE } from "#core/shared/ledger/chart";
import { fiscalYearOf, fiscalYearRange } from "#core/shared/finance/reports";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { booksAccessFrom, oversightSpecs } from "#core/server/utils/books-access";
import { buildStatements, linesOfYear } from "#core/shared/ledger/statements/build";
import { reportReminders } from "#core/shared/ledger/rules/reminders";
import { statementSetFor } from "#core/shared/ledger/statements/select";
import type { ReserveNote, StatementBudgetLine, StatementFund, StatementLineIn } from "#core/shared/ledger/statements/common";

const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
const YEAR = /^\d{4}$/;

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  await requireUserSession(event);
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const flag = process.env.FUND_LEDGER;
  if (flag !== "1") throw createError({ statusCode: 404, message: "Not found" });

  const org = { organization: { _eq: orgId } };
  const first = await readItemsBatch<string>({
    members: orgMembersSpec(orgId),
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["id", "name", "slug", "modules", "payment_setup", "timezone", "fiscal_year_start_month", "governing_law", "owners_see_finances"],
      limit: 1,
    },
    ...oversightSpecs(orgId),
    firstEntry: { collection: "ledger_entries", filter: org, fields: ["entry_date"], sort: ["entry_date"], limit: 1 },
  });
  const orgRow = (first.org?.[0] ?? null) as Record<string, any> | null;
  if (!ledgerScope(orgRow, flag).on) throw createError({ statusCode: 404, message: "Not found" });
  const today = localIsoDate(orgTimeZone(orgRow as never), new Date());
  const access = await booksAccessFrom(event, (first.members ?? []) as any[], first as any, today);
  if (!access.allowed) throw createError({ statusCode: 403, message: "Statements are for people who can see the books." });
  if (q.probe) return { on: true, manage: access.mayManage };

  const startMonth = Number(orgRow?.fiscal_year_start_month) || 1;
  const thisYear = fiscalYearOf(today, startMonth);
  const firstDate = (first.firstEntry?.[0]?.entry_date as string | undefined) ?? null;
  const firstYear = firstDate ? fiscalYearOf(firstDate, startMonth) : thisYear;
  const years = Array.from({ length: Math.max(1, thisYear - firstYear + 1) }, (_, i) => thisYear - i);
  const year = YEAR.test(String(q.year ?? "")) && years.includes(Number(q.year)) ? Number(q.year) : thisYear;
  const range = fiscalYearRange(year, startMonth);

  const read = await readItemsBatch<string>({
    lines: {
      collection: "ledger_lines",
      filter: { ...org, entry_date: { _lte: range.end } },
      // By fund and account only: never member or unit.
      fields: ["entry.id", "entry.rule", "entry.kind", "entry_date", "fund", "account", "amount_cents", "bank_account", "counter_fund", "charge"],
      limit: -1,
    },
    charges: { collection: "payment_requests", filter: org, fields: ["id", "request_type"], limit: -1 },
    funds: { collection: "finance_funds", filter: org, fields: ["id", "name", "kind", "purpose", "sirs", "assessment_notice", "close_out"], limit: -1 },
    banks: { collection: "bank_accounts", filter: org, fields: ["id", "name"], limit: -1 },
    labels: { collection: "ledger_account_labels", filter: org, fields: ["account", "label"], limit: -1 },
    budgets: { collection: "budgets", filter: { ...org, fiscal_year: { _eq: year }, state: { _eq: "adopted" } }, fields: ["id", "fund"], limit: -1 },
    budgetLines: { collection: "budget_lines", filter: { ...org, budget: { fiscal_year: { _eq: year }, state: { _eq: "adopted" } } }, fields: ["budget", "kind", "category", "amount"], limit: -1 },
    ledgerYear: { collection: "ledger_years", filter: { ...org, fiscal_year: { _eq: year } }, fields: ["reserve_notes", "state", "tier"], limit: 1 },
    study: { collection: "hoa_financial_reports", filter: { ...org, report_type: { _eq: "reserve_study" } }, fields: ["period_end"], sort: ["-period_end"], limit: 1 },
    rules: { collection: "jurisdiction_rules", fields: ["id", "jurisdiction", "community_kind", "rule", "effective_from", "effective_to", "data", "citation", "source_url", "confirmed", "note"], limit: -1 },
    parcels: { collection: "hoa_units", count: "*", filter: org },
  });

  const lines: StatementLineIn[] = (read.lines ?? []).map((l: any) => ({
    entry: idOf(l.entry) ?? "",
    rule: String(l.entry?.rule ?? ""),
    kind: l.entry?.kind ?? "event",
    entry_date: String(l.entry_date ?? ""),
    fund: idOf(l.fund) ?? "",
    account: String(l.account),
    amount_cents: Number(l.amount_cents) || 0,
    bank_account: idOf(l.bank_account),
    counter_fund: idOf(l.counter_fund),
    charge: idOf(l.charge),
  }));
  // A charge's income account (spec-fund-ledger §3); opening balances forward read as regular assessments.
  const chargeAccounts: Record<string, string> = {};
  for (const c of (read.charges ?? []) as any[]) chargeAccounts[c.id] = (INCOME_ACCOUNT_BY_CHARGE_TYPE as Record<string, string>)[c.request_type] ?? "4000";

  const funds = ((read.funds ?? []) as any[]).map((f): StatementFund => ({ id: f.id, name: f.name, kind: f.kind, purpose: f.purpose ?? null, sirs: !!f.sirs, assessment_notice: f.assessment_notice ?? null, close_out: f.close_out ?? null }));
  const operating = funds.find((f) => f.kind === "operating")?.id ?? null;
  const fundOfBudget = new Map(((read.budgets ?? []) as any[]).map((b) => [b.id, idOf(b.fund) ?? operating]));
  const budgets: Record<string, StatementBudgetLine[]> = {};
  for (const b of (read.budgetLines ?? []) as any[]) {
    const fund = fundOfBudget.get(idOf(b.budget) ?? "");
    if (!fund) continue;
    (budgets[fund] ??= []).push({ kind: b.kind, category: String(b.category), amount_cents: Math.round(Number(b.amount || 0) * 100) });
  }

  const input = {
    year: range,
    lines,
    funds,
    labels: Object.fromEntries(((read.labels ?? []) as any[]).map((l) => [l.account, l.label])),
    bankAccounts: Object.fromEntries(((read.banks ?? []) as any[]).map((b) => [b.id, b.name ?? "Bank account"])),
    chargeAccounts,
    budgets,
    reserveNotes: (read.ledgerYear?.[0]?.reserve_notes ?? undefined) as Record<string, ReserveNote> | undefined,
    reserveStudyDate: (read.study?.[0]?.period_end as string | undefined) ?? null,
  };
  const set = statementSetFor({
    rows: (read.rules ?? []) as any[],
    governingLaw: orgRow?.governing_law ?? null,
    yearEnd: range.end,
    lines: linesOfYear(input),
    parcels: Number(read.parcels?.[0]?.count ?? 0),
    hasReserveFund: funds.some((f) => f.kind === "reserve"),
  });
  const ruleShown = (r: any) => (r ? { id: r.id ?? null, citation: r.citation ?? null, effective_from: r.effective_from, confirmed: r.confirmed ?? null, note: r.note ?? null } : null);

  return {
    year,
    years,
    range,
    startMonth,
    orgName: orgRow?.name ?? null,
    closed: read.ledgerYear?.[0]?.state === "closed",
    tier: set.tier ? { code: set.tier.code, name: set.tier.name, basis: set.tier.basis } : null,
    tierRule: ruleShown(set.tierRule),
    revenueRule: ruleShown(set.revenueRule),
    revenueCents: set.revenueCents,
    cover: set.cover,
    noReservesText: set.noReservesText,
    noReservesRule: ruleShown(set.noReservesRule),
    tierCount: set.tierCount,
    reminders: reportReminders({ rows: (read.rules ?? []) as any[], governingLaw: orgRow?.governing_law ?? null, yearEnd: range.end, revenueCents: set.revenueCents, units: Number(read.parcels?.[0]?.count ?? 0) }),
    statements: buildStatements(input, set.order, { noReservesText: set.noReservesText }),
  };
});
