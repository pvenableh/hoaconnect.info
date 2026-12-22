/**
 * The year to date for a mid-year start (docs/spec-fund-ledger.md L28; plan call O4; package M.1). Pure.
 *
 * What the old books say a fund took in and spent between the first day of the fiscal year and the day the
 * books start here, typed by category, becomes the signed lines `postL28Opening` carries (`year_to_date`:
 * income credit, expense debit, by account and fund). No rule is invented: this only names the chart
 * account of each category by the table the ledger already uses (INCOME_ACCOUNT_BY_CHARGE_TYPE,
 * EXPENSE_ACCOUNT_BY_CATEGORY), and refuses what L28 refuses.
 */
import { EXPENSE_ACCOUNT_BY_CATEGORY, INCOME_ACCOUNT_BY_CHARGE_TYPE, expenseAccountFor, type AccountCode, type ChargeType } from "../chart";
import type { ExpenseCategory } from "../../finance/categories";
import type { OpeningInput } from "./rules-books";

export interface YearToDateEntry {
  /** The fund; null is Operating. */
  fund: string | null;
  /** `income`: a charge type or `interest_earned`; `expense`: an expense category key; `waived`: a charge type given up. */
  kind: "income" | "expense" | "waived";
  category: string;
  /** Always positive: the amount, in cents. */
  cents: number;
}

export class YearToDateError extends Error {}

/** The chart account of one typed line. Unknown income reads as other income (4300); unknown expense as other (5110). */
export function accountOfYearToDate(e: Pick<YearToDateEntry, "kind" | "category">): AccountCode {
  if (e.kind === "expense") return expenseAccountFor(e.category);
  if (e.kind === "waived") return "4900";
  if (e.category === "interest_earned") return "4200";
  if (e.category === "balance_forward") throw new YearToDateError("A balance brought forward is part of the opening entry, not income.");
  return (INCOME_ACCOUNT_BY_CHARGE_TYPE as Record<string, AccountCode>)[e.category as Exclude<ChargeType, "balance_forward">] ?? "4300";
}

/** Typed lines to the signed lines the opening entry carries, one per fund and account, zero lines left out. */
export function yearToDateLines(entries: readonly YearToDateEntry[]): NonNullable<OpeningInput["year_to_date"]> {
  const sums = new Map<string, { fund: string | null; account: AccountCode; cents: number }>();
  for (const e of entries) {
    if (!Number.isInteger(e.cents) || e.cents < 0) throw new YearToDateError(`${e.category}: an amount must be whole cents, not negative (it is ${e.cents}).`);
    const account = accountOfYearToDate(e);
    const signed = e.kind === "income" ? -e.cents : e.cents;
    const key = `${e.fund ?? ""}|${account}`;
    const cur = sums.get(key) ?? { fund: e.fund, account, cents: 0 };
    cur.cents += signed;
    sums.set(key, cur);
  }
  return [...sums.values()].filter((l) => l.cents !== 0).sort((a, b) => String(a.fund).localeCompare(String(b.fund)) || a.account.localeCompare(b.account));
}

export const EXPENSE_CATEGORIES_KNOWN: readonly string[] = Object.keys(EXPENSE_ACCOUNT_BY_CATEGORY satisfies Record<ExpenseCategory, AccountCode>);
