/**
 * The budget, the pure half (docs/plan-finance-dashboard.md §5a,
 * docs/spec-finance-dashboard.md §2 test 9). A line is a category and a year
 * amount; it spreads evenly over the fiscal year's twelve months unless the
 * Treasurer typed the months. "Budget to date" is the sum of the months so far.
 *
 * Months are in fiscal order: index 0 is the fiscal year's first month
 * (`fiscal_year_start_month`), index 11 its last. `budget_lines.months` is
 * stored in the same order, in dollars.
 *
 * FD.2a adds start-from and the screen on top. Pure: no Directus, no clock.
 */

/** One `budget_lines` row as the reader needs it. Directus decimals arrive as strings. */
export interface BudgetLineLike {
  kind?: string | null;
  category?: string | null;
  amount?: unknown;
  /** Twelve dollar amounts in fiscal order, or null for an even spread. */
  months?: unknown;
}

/** A period inside one fiscal year: one month, or the year to date through a month (both by fiscal index 0–11). */
export type BudgetPeriod = { kind: "month"; index: number } | { kind: "to_date"; through: number };

const toCents = (v: unknown): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/** `months` as twelve cent amounts when it is a usable list of twelve, else null. */
function typedMonths(months: unknown): number[] | null {
  let list = months;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list) || list.length !== 12) return null;
  return list.map(toCents);
}

/**
 * A line's twelve months in cents, fiscal order. Typed months win; otherwise
 * the year amount spreads evenly, cents exact, the remainder on the last month.
 */
export function lineMonthsCents(line: BudgetLineLike): number[] {
  const typed = typedMonths(line.months);
  if (typed) return typed;
  const year = toCents(line.amount);
  const base = Math.trunc(year / 12);
  return Array.from({ length: 12 }, (_, i) => (i === 11 ? year - base * 11 : base));
}

/** A line's twelve months in dollars, fiscal order. */
export function lineMonths(line: BudgetLineLike): number[] {
  return lineMonthsCents(line).map((c) => c / 100);
}

const clampIndex = (i: number) => Math.min(11, Math.max(0, Math.trunc(Number(i) || 0)));

/** A line's budget for the period, in cents. */
export function linePeriodCents(line: BudgetLineLike, period: BudgetPeriod): number {
  const months = lineMonthsCents(line);
  if (period.kind === "month") return months[clampIndex(period.index)]!;
  const through = clampIndex(period.through);
  return months.slice(0, through + 1).reduce((s, c) => s + c, 0);
}

/** Budget for the period by category, in dollars, for one kind of line (`income` or `expense`). */
export function budgetByCategory(lines: readonly BudgetLineLike[], period: BudgetPeriod, kind: "income" | "expense"): Map<string, number> {
  const cents = new Map<string, number>();
  for (const l of lines) {
    if ((l.kind ?? "expense") !== kind) continue;
    const cat = l.category || "other";
    cents.set(cat, (cents.get(cat) ?? 0) + linePeriodCents(l, period));
  }
  return new Map([...cents].map(([k, c]) => [k, c / 100]));
}

/** The whole budget for the period, in dollars, for one kind of line. */
export function budgetTotal(lines: readonly BudgetLineLike[], period: BudgetPeriod, kind: "income" | "expense"): number {
  let c = 0;
  for (const l of lines) if ((l.kind ?? "expense") === kind) c += linePeriodCents(l, period);
  return c / 100;
}

/** The fiscal index (0–11) of a "YYYY-MM" month for a year starting in `startMonth`. */
export function fiscalMonthIndex(month: string, startMonth: number): number {
  const m = Number(String(month).slice(5, 7));
  const s = startMonth >= 1 && startMonth <= 12 ? Math.trunc(startMonth) : 1;
  return (((m - s) % 12) + 12) % 12;
}
