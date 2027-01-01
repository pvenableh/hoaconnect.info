/**
 * Past Years' statement years as the finances reader takes them
 * (docs/spec-finance-year-parts.md §2): read by the Finances page and by a
 * budget started from last year's spending, so both see the same year.
 */
import { pastYearFigures } from "#core/shared/bank/past-year-figures";
import { pastRowsFilter } from "#core/shared/bank/past-rows";
import type { StatementSpan } from "#core/shared/bank/statement-gaps";
import type { PastStatement } from "#core/shared/bank/past-summary";
import { lockedMonthsOf, monthsCovered } from "#core/shared/finance/month-sources";
import { monthYear } from "#core/shared/finance/month-totals";
import { cents } from "#core/shared/money/charge-corrections";
import type { FinancesViewer } from "#core/shared/reporting/finances";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export interface StatementYear {
  year: number;
  /** The months owners see. */
  shared: ReadonlySet<string>;
}

/** Every statements year, closed or open. */
export const pastYearsSpec = (orgId: string) => ({
  collection: "past_years",
  filter: { organization: { _eq: orgId }, source: { _eq: "statements" } },
  fields: ["year", "shared_at", "unshared_at", "shared_through"],
  limit: -1,
});

/** The years the viewer may read: every one for the board, those with a shared month for an owner. */
export const statementYearsOf = (rows: readonly any[] | null | undefined, viewer: FinancesViewer, startMonth: number, bookStart: string | null): StatementYear[] =>
  (rows ?? [])
    .map((y) => ({ year: Number(y.year), shared: new Set(lockedMonthsOf(y, startMonth, bookStart)) }))
    .filter((y) => Number.isInteger(y.year) && (viewer === "board" || y.shared.size));

/**
 * The labelled bank rows as the worksheet reads them, each year's entries and
 * months with records, and the statements behind the balances. A year is
 * answered in two parts, the months owners see and the rest; an owner is given
 * the first alone. `rows` and `statements` stay whole: a balance is worked out
 * from every row since a statement began, and `monthGaps` answers one only
 * where both months are the viewer's to read.
 */
export async function readStatementYears(orgId: string, years: readonly StatementYear[], viewer: FinancesViewer, startMonth: number, operatingFundId: string | null, bookStart: string | null, opts: { detail?: boolean } = {}) {
  const org = { organization: { _eq: orgId } };
  const data = (await readItemsBatch({
    rows: {
      collection: "bank_transactions",
      fields: ["id", "date", "amount", "account"],
      filter: { _and: [org, { removed_at: { _null: true } }, { pending: { _eq: false } }, pastRowsFilter(bookStart)] },
      limit: -1,
    },
    lines: { collection: "bank_row_lines", fields: ["row", "amount", "kind", "unit", "fund", "category", "for_months", "confirmed_by", "vendor.id", "vendor.company", "vendor.name", "vendor.hoa_member"], filter: org, limit: -1 },
    imports: { collection: "bank_statement_imports", fields: ["account", "period_start", "period_end", "opening_balance", "closing_balance"], filter: { ...org, state: { _neq: "removed" } }, limit: -1 },
  })) as Record<string, any[]>;
  const lines = new Map<string, any[]>();
  for (const l of data.lines ?? []) lines.set(String(idOf(l.row)), [...(lines.get(String(idOf(l.row))) ?? []), l]);
  const rows = (data.rows ?? []).map((r) => ({
    id: String(r.id),
    date: String(r.date).slice(0, 10),
    cents: Math.round(Number(r.amount) * 100),
    name: "",
    accountId: idOf(r.account),
    lines: (lines.get(String(r.id)) ?? []).map((l) => ({
      cents: Math.round(Number(l.amount) * 100),
      kind: String(l.kind),
      unitId: idOf(l.unit),
      fundId: idOf(l.fund),
      category: l.category ?? null,
      forMonths: Array.isArray(l.for_months) ? l.for_months : null,
      confirmed: !!idOf(l.confirmed_by),
      vendor: l.vendor && typeof l.vendor === "object" ? l.vendor : null,
    })),
  }));
  /** Every statement's span, with the balances it gave, for whether one is missing. */
  const spans: StatementSpan[] = (data.imports ?? [])
    .filter((i) => idOf(i.account) && i.period_start && i.period_end)
    .map((i) => ({ accountId: idOf(i.account)!, start: String(i.period_start).slice(0, 10), end: String(i.period_end).slice(0, 10), openingCents: i.opening_balance == null ? null : cents(i.opening_balance), closingCents: i.closing_balance == null ? null : cents(i.closing_balance) }));
  const statements: PastStatement[] = (data.imports ?? [])
    .filter((i) => idOf(i.account) && i.period_start && i.period_end && i.opening_balance != null && i.closing_balance != null)
    .map((i) => ({ accountId: idOf(i.account)!, start: String(i.period_start).slice(0, 10), end: String(i.period_end).slice(0, 10), openingCents: cents(i.opening_balance), closingCents: cents(i.closing_balance) }));
  // A month has records when a row is dated in it or a statement covers it.
  const withRecords = [...new Set([...rows.map((r) => r.date.slice(0, 7)), ...statements.flatMap(monthsCovered)])];
  return {
    rows,
    statements,
    spans,
    years: years.flatMap(({ year, shared }) => {
      const months = withRecords.filter((m) => monthYear(m, startMonth) === year);
      const entries = pastYearFigures({ year, startMonth, rows, operatingFundId, datedBy: "bank", detail: opts.detail });
      const part = (seen: boolean) => ({
        year,
        shared: seen,
        months: months.filter((m) => shared.has(m) === seen),
        entries: entries.filter((e) => shared.has(e.date.slice(0, 7)) === seen),
      });
      return viewer === "owner" ? [part(true)] : [part(true), part(false)];
    }),
  };
}
