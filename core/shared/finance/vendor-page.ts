/**
 * One vendor's page (docs/plan-finance-dashboard.md §4b): every expense
 * recorded to a directory vendor, newest first, in fiscal years, each with
 * what was paid. A list and a total; nothing is checked or advised.
 *
 * The board reads every expense, whatever its state, with its id and whether
 * a bank transaction is linked to it. An owner reads what Finances counts for
 * owners under that vendor (`ownerVendorExpenses`), and only a date, title,
 * category and amount. Null for an owner means there is no page to open: the
 * vendor is an owner, or nothing paid to it is theirs to see.
 *
 * Pure: no Directus, no clock.
 */
import { fiscalYearLabel, ownerVendorExpenses, startMonthFrom, type FinExpense, type FinFund } from "../reporting/finances";
import { fiscalYearOf, fiscalYearRange } from "./reports";
import { expenseCategoryLabel } from "./categories";

export interface VendorPageLine {
  date: string;
  title: string;
  category: string;
  amount: number;
  /** Board only, from here down. */
  expenseId?: string;
  status?: string;
  /** A bank transaction is linked to it. */
  atBank?: boolean;
}

export interface VendorPageYear {
  /** Null: expenses with no date at all (board only). */
  year: number | null;
  label: string;
  /** Paid in the year. */
  paid: number;
  lines: VendorPageLine[];
}

export type VendorExpense = FinExpense & { date_created?: string | null };

const day = (v: unknown) => String(v ?? "").slice(0, 10);
const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100);

function byYear(lines: Array<VendorPageLine & { paid: boolean }>, startMonth: number): VendorPageYear[] {
  const years = new Map<number | null, { c: number; lines: VendorPageLine[] }>();
  for (const { paid, ...line } of [...lines].sort((a, b) => b.date.localeCompare(a.date))) {
    const year = line.date ? fiscalYearOf(line.date, startMonth) : null;
    const y = years.get(year) ?? { c: 0, lines: [] };
    if (paid) y.c += cents(line.amount);
    y.lines.push(line);
    years.set(year, y);
  }
  // Newest date first already, so the years are too, and the undated are last.
  return [...years].map(([year, y]) => ({ year, label: year === null ? "No date" : fiscalYearLabel(year, startMonth), paid: y.c / 100, lines: y.lines }));
}

/** The board's: every expense given, dated by the day it was paid, else the expense's own date, else the day it was entered. */
export function boardVendorYears(input: { expenses: readonly VendorExpense[]; atBank: ReadonlySet<string>; startMonth: unknown }): VendorPageYear[] {
  return byYear(
    input.expenses.map((e) => ({
      date: day((e.status === "paid" && e.paid_date) || e.expense_date || e.date_created),
      title: e.title || "Expense",
      category: expenseCategoryLabel(e.category || "other"),
      amount: num(e.amount),
      expenseId: e.id,
      status: e.status || "draft",
      atBank: input.atBank.has(e.id),
      paid: e.status === "paid",
    })),
    startMonthFrom(input.startMonth)
  );
}

export interface OwnerVendorInput {
  expenses: readonly VendorExpense[];
  funds: FinFund[];
  memberNames: ReadonlySet<string>;
  startMonth: unknown;
  /** The books' start: Finances shows owners nothing for a year that ended before it. */
  booksStart: string | null;
  /** Months ("YYYY-MM") Finances reads from figures the board typed: their recorded expenses are not shown to owners here either. */
  typedMonths?: readonly string[];
}

function ownerEntries(input: OwnerVendorInput) {
  const startMonth = startMonthFrom(input.startMonth);
  return ownerVendorExpenses(input).filter((e) => {
    const d = day(e.date);
    return !!d && !input.typedMonths?.includes(d.slice(0, 7)) && (!input.booksStart || fiscalYearRange(fiscalYearOf(d, startMonth), startMonth).end >= input.booksStart);
  });
}

/** An owner's, or null when the vendor has no page for owners. */
export function ownerVendorYears(input: OwnerVendorInput): VendorPageYear[] | null {
  const entries = ownerEntries(input);
  if (!entries.length) return null;
  return byYear(
    entries.map((e) => ({ date: day(e.date), title: e.row.title || "Expense", category: expenseCategoryLabel(e.row.category || "other"), amount: cents(e.amount) / 100, paid: true })),
    startMonthFrom(input.startMonth)
  );
}

const refOf = (e: VendorExpense): string | null => {
  const ref = e.vendor_ref;
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id || null;
};

/** The vendors that have a page: for the board, any with an expense; for an owner, any `ownerVendorYears` would open. */
export const vendorIdsWithExpenses = (expenses: readonly VendorExpense[]): string[] => [...new Set(expenses.map(refOf).filter((id): id is string => !!id))];
export const ownerVendorIds = (input: OwnerVendorInput): string[] => vendorIdsWithExpenses(ownerEntries(input).map((e) => e.row));
