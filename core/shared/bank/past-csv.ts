/**
 * Past Years rows as a CSV for QuickBooks (docs/plan-bank-pdf-wizard.md,
 * "Download as CSV"): `Date` (MM/DD/YYYY), `Description`, `Amount` (money in
 * positive, no `$` or commas), oldest first. Pure.
 */
import { toCsv } from "../export/csv";
import { safeCell } from "../finance/finances-csv";
import { fiscalYearOf } from "../finance/reports";

export function bankRowsCsv(rows: ReadonlyArray<{ date: string; cents: number; name: string | null }>): string {
  return toCsv(
    ["Date", "Description", "Amount"],
    [...rows]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((r) => [
        `${r.date.slice(5, 7)}/${r.date.slice(8, 10)}/${r.date.slice(0, 4)}`,
        // One line per row, and never a formula: the bank's wording is untrusted.
        safeCell((r.name ?? "").replace(/\s+/g, " ").trim()),
        // A string, so a negative amount is not taken for a formula and keeps its cents.
        (r.cents / 100).toFixed(2),
      ]),
  );
}

/** The fiscal years the statements' periods touch, oldest first. */
export function statementYears(periods: ReadonlyArray<{ periodStart: string | null; periodEnd: string | null }>, startMonth: number): number[] {
  const years = new Set<number>();
  for (const p of periods) {
    const from = p.periodStart ?? p.periodEnd;
    const to = p.periodEnd ?? p.periodStart;
    if (!from || !to) continue;
    for (let y = fiscalYearOf(from, startMonth); y <= fiscalYearOf(to, startMonth); y++) years.add(y);
  }
  return [...years].sort((a, b) => a - b);
}
