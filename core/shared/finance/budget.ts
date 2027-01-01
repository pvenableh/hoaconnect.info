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
 * Start-from, the tidying of edited lines and what changed between two sets of
 * lines are here too. Pure: no Directus, no clock.
 */
import { EXPENSE_CATEGORY_KEYS } from "./categories";

/** One `budget_lines` row as the reader needs it. Directus decimals arrive as strings. */
export interface BudgetLineLike {
  kind?: string | null;
  category?: string | null;
  amount?: unknown;
  /** Twelve dollar amounts in fiscal order, or null for an even spread. */
  months?: unknown;
}

/** A period inside one fiscal year, by fiscal index 0–11: one month, the year to date through a month, or a list of months (those with records). */
export type BudgetPeriod = { kind: "month"; index: number } | { kind: "to_date"; through: number } | { kind: "months"; indexes: readonly number[] };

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
  if (period.kind === "months") return [...new Set(period.indexes)].reduce((s, i) => s + (months[i] ?? 0), 0);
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

// ── Start from, edits and what changed ──────────────────────────────────────

export type BudgetKind = "income" | "expense";
export type BudgetSource = "actuals" | "budget" | "blank";

/** One line as the routes store and answer it. */
export interface BudgetLine {
  kind: BudgetKind;
  category: string;
  /** The year, dollars. */
  amount: number;
  /** Twelve dollar amounts in fiscal order, or null for an even spread. */
  months: number[] | null;
}

/** The parts of the finances reader's answer a budget starts from (`buildFinances`, board viewer). */
export interface ActualsForBudget {
  byCategory: ReadonlyArray<{ category: string; total: number }>;
  incomeByType: ReadonlyArray<{ key?: string; group: string; total: number }>;
}

/** Past Years money nobody has labelled yet: no budget line can hold it. */
const NOT_LABELLED = "not_labelled";
const BUDGET_EXPENSES: ReadonlySet<string> = new Set(EXPENSE_CATEGORY_KEYS);

/** What a budget started from these figures leaves out because it is not labelled: money out, in dollars. */
export const unlabelledSpending = (actuals: ActualsForBudget): number => actuals.byCategory.find((r) => r.category === NOT_LABELLED)?.total ?? 0;

/**
 * Lines as they are stored: one per kind and category, in cents. Typed months
 * win and set the year amount; months that are an even spread of the year are
 * stored as null; a line for nothing is dropped.
 */
export function normalizeBudgetLines(lines: ReadonlyArray<BudgetLineLike>): BudgetLine[] {
  const out = new Map<string, BudgetLine>();
  for (const l of lines) {
    const kind: BudgetKind = l.kind === "income" ? "income" : "expense";
    const category = l.category || "other";
    let months = typedMonths(l.months);
    const year = months ? months.reduce((s, c) => s + c, 0) : toCents(l.amount);
    if (year <= 0) continue;
    if (months && lineMonthsCents({ amount: year / 100 }).every((c, i) => c === months![i])) months = null;
    out.set(`${kind}:${category}`, { kind, category, amount: year / 100, months: months ? months.map((c) => c / 100) : null });
  }
  return [...out.values()];
}

/**
 * Last year's actual figures as a budget: each amount spread evenly. A category
 * that netted nothing or less is left out, and so is what a past year adds to
 * the list: money not labelled yet, and refunds to owners.
 */
export function linesFromActuals(actuals: ActualsForBudget): BudgetLine[] {
  const income = new Map<string, number>();
  for (const r of actuals.incomeByType) if (r.key !== NOT_LABELLED) income.set(r.group, (income.get(r.group) ?? 0) + toCents(r.total));
  return normalizeBudgetLines([
    ...[...income].map(([category, c]) => ({ kind: "income", category, amount: c / 100 })),
    ...actuals.byCategory.filter((r) => BUDGET_EXPENSES.has(r.category)).map((r) => ({ kind: "expense", category: r.category, amount: r.total })),
  ]);
}

/**
 * A new budget's first lines. `actuals` and `previous` are last year's.
 * `bankFeesCents` is the fee estimate (docs/spec-payout-clarity.md §7.2): a
 * blank budget gets it as its "Bank and processing fees" line, last year's
 * actuals (read without the covered fees) get it added to the typed bank fees,
 * both in whole dollars rounded up. Last year's budget keeps the board's line.
 */
export function startFromLines(
  source: BudgetSource,
  from: { actuals?: ActualsForBudget | null; previous?: ReadonlyArray<BudgetLineLike> | null; bankFeesCents?: number | null } = {}
): BudgetLine[] {
  if (source === "budget") return normalizeBudgetLines(from.previous ?? []);
  const lines = source === "actuals" && from.actuals ? linesFromActuals(from.actuals) : [];
  if (from.bankFeesCents == null) return lines;
  const isFees = (l: BudgetLine) => l.kind === "expense" && l.category === "bank_fees";
  const typed = toCents(lines.find(isFees)?.amount);
  const amount = Math.ceil((typed + from.bankFeesCents) / 100);
  return normalizeBudgetLines([...lines.filter((l) => !isFees(l)), { kind: "expense", category: "bank_fees", amount }]);
}

export interface BudgetChange {
  kind: BudgetKind;
  category: string;
  /** The year amount before and after; 0 where there was no line. */
  from: number;
  to: number;
  /** The twelve months before and after, fiscal order. */
  fromMonths: number[];
  toMonths: number[];
}

/** The lines that differ between two budgets, by year amount or by how the months fall. */
export function budgetChanges(before: ReadonlyArray<BudgetLineLike>, after: ReadonlyArray<BudgetLineLike>): BudgetChange[] {
  const keyed = (list: ReadonlyArray<BudgetLineLike>) => new Map(normalizeBudgetLines(list).map((l) => [`${l.kind}:${l.category}`, l]));
  const a = keyed(before);
  const b = keyed(after);
  const out: BudgetChange[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const was = a.get(key);
    const is = b.get(key);
    const line = (is ?? was)!;
    const fromMonths = was ? lineMonths(was) : lineMonths({ amount: 0 });
    const toMonths = is ? lineMonths(is) : lineMonths({ amount: 0 });
    if (fromMonths.every((v, i) => toCents(v) === toCents(toMonths[i]))) continue;
    out.push({ kind: line.kind, category: line.category, from: was?.amount ?? 0, to: is?.amount ?? 0, fromMonths, toMonths });
  }
  return out;
}
