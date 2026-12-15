/**
 * The Finances page's figures as CSV (docs/plan-finance-dashboard.md §2): one
 * file, rows of `Section, Name, Amount, Budget, Last year`, built from the
 * answer the viewer already holds, so a download can say nothing the page does
 * not. Pure.
 */
import { toCsv } from "../export/csv";
import { yearSourceTag, type FinancesAnswer } from "../reporting/finances";

/**
 * A spreadsheet runs a cell that starts with = + - @ (or a tab or return) as a
 * formula. Text cells get a leading apostrophe so a vendor named "=HYPERLINK(…)"
 * stays text. Numbers are written as numbers and need none.
 */
export function safeCell(v: string | number | null | undefined): string | number {
  if (v == null) return "";
  if (typeof v === "number") return v;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

export function financesCsv(a: FinancesAnswer): string {
  const rows: Array<Array<string | number | null>> = [];
  const add = (section: string, name: string, amount: number | null, budget: number | null = null, lastYear: number | null = null) =>
    rows.push([safeCell(section), safeCell(name), amount, budget, lastYear]);

  const period = a.period.kind === "month" ? (a.months.find((m) => m.month === a.period.month)?.label ?? a.period.start) : `${a.yearLabel}, ${a.period.start} to ${a.period.end}`;
  add("Period", period, null);
  const source = yearSourceTag(a, a.year);
  if (source) add("Source", source, null);
  for (const m of a.typedMonths ?? []) add("Closing balance", m.label, m.closingBalance);
  add("Totals", "Money in", a.moneyIn);
  add("Totals", "Money out", a.moneyOut);
  add("Totals", "Net", a.net);
  if (a.budget) add(a.budget.draft ? "Totals (draft budget)" : "Totals", "Budget for money out", a.budget.expense);
  for (const m of a.months) add("By month, money in", m.label, m.income);
  for (const m of a.months) add("By month, money out", m.label, m.expense);
  for (const c of a.byCategory) add("Where it went, by category", c.label, c.total, c.budget);
  for (const v of a.byVendor ?? []) add("Where it went, by vendor", v.name, v.total);
  for (const t of a.thisYearAndLast) add("This year and last", t.label, t.thisYear, null, t.lastYear);
  for (const i of a.incomeByType) add("Where it came from", i.label, i.total);
  return toCsv(["Section", "Name", "Amount", "Budget", "Last year"], rows);
}
