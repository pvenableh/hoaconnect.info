/**
 * Shared pieces of the year's statements (docs/spec-month-close.md §6; package Y.1).
 * Pure: no Directus, no Nuxt, no clock. Money is whole cents.
 */

/** Under every statement's title (spec §6.2). */
export const RECORDS_MARK = "Prepared from the association's records. Not compiled, reviewed or audited.";

/** The cover line when no rules row covers the community (spec §6.2). */
export const NO_RULES_LINE = "No reporting rules for this state yet; ask your accountant which report the law requires.";

/** Beside anything drawn from the rules table (spec §10). */
export const NOT_LEGAL_ADVICE = "Not legal advice; confirm with your association's attorney.";

export type StatementId =
  | "cash_receipts"
  | "balance_sheet"
  | "revenues_expenses"
  | "changes_in_fund_balances"
  | "cash_flows"
  | "reserve_schedule"
  | "special_assessments";

/** A ledger line as the statements read it: the line with its entry's rule, kind and date. */
export interface StatementLineIn {
  entry: string;
  rule: string;
  kind: "event" | "reversal" | "opening" | "adjusting" | "closing";
  entry_date: string;
  fund: string;
  account: string;
  /** Signed whole cents; debit positive. */
  amount_cents: number;
  bank_account?: string | null;
  counter_fund?: string | null;
  charge?: string | null;
}

export interface StatementFund {
  id: string;
  name: string;
  kind: "operating" | "reserve" | "special_assessment" | "other";
  purpose?: string | null;
  sirs?: boolean | null;
  assessment_notice?: { sent_on?: string | null; how?: string | null } | null;
  close_out?: { kind?: string | null; cents?: number | null; decided_on?: string | null } | null;
}

/** What the year-close screen keeps per reserve fund (`ledger_years.reserve_notes`, spec §6.8). */
export interface ReserveNote {
  annual_needed_cents?: number | null;
  method?: string | null;
  estimated_on?: string | null;
  interest_policy?: string | null;
  waived?: boolean | null;
  straight_line_cents?: number | null;
}

/** One adopted budget line, in cents. Income `category` is an income group key; expense is a category key. */
export interface StatementBudgetLine {
  kind: "income" | "expense";
  category: string;
  amount_cents: number;
}

export interface StatementsInput {
  /** First and last day of the fiscal year. */
  year: { start: string; end: string };
  /**
   * Every line dated up to the year's last day: those before the year (any kind)
   * give the opening balances; the year's own `closing` lines are left out here.
   */
  lines: readonly StatementLineIn[];
  funds: readonly StatementFund[];
  /** The accountant's names (`ledger_account_labels`), by chart code. */
  labels?: Readonly<Record<string, string>>;
  /** Bank account names, by id. */
  bankAccounts?: Readonly<Record<string, string>>;
  /** A charge's income account (its `request_type` through the chart's map), by charge id. */
  chargeAccounts?: Readonly<Record<string, string>>;
  /** Adopted budgets of the year, by fund id. */
  budgets?: Readonly<Record<string, readonly StatementBudgetLine[]>>;
  /** `ledger_years.reserve_notes`, by fund id. */
  reserveNotes?: Readonly<Record<string, ReserveNote>>;
  /** The latest reserve study's date (`hoa_financial_reports`, `report_type` reserve_study). */
  reserveStudyDate?: string | null;
}

/** A cell: cents, text, or nothing (left out of a total). */
export type Cell = number | string | null;

export interface StatementColumn {
  id: string;
  label: string;
  /** Text, not money. */
  text?: boolean;
}

export interface StatementRow {
  key: string;
  label: string;
  cells: Record<string, Cell>;
  /** A heading or total, drawn bold. */
  strong?: boolean;
  /**
   * How the row adds to the cash at the end (cash report only): +1 adds, −1 takes
   * away, 0 is a subtotal or a balance and is not added.
   */
  effect?: 1 | -1 | 0;
}

export interface Statement {
  id: StatementId;
  title: string;
  mark: string;
  columns: StatementColumn[];
  rows: StatementRow[];
  notes: string[];
}

export const TOTAL = "total";

/** Interfund accounts: they net to zero across funds and are left out of the total column. */
export const INTERFUND = new Set(["1200", "1210", "2200", "2210"]);
export const CASH = new Set(["1000", "1050", "1060"]);

export const isRevenue = (a: string) => a >= "4000" && a <= "4900";
export const isExpense = (a: string) => a >= "5000" && a <= "5110";
/** The accounts whose balance, sign turned, is the fund balance (spec §6.4). */
export const isFundBalance = (a: string) => a === "3000" || a === "3100" || a === "3200" || isRevenue(a) || isExpense(a);

export function cellCents(row: StatementRow | undefined, column: string): number {
  const v = row?.cells[column];
  return typeof v === "number" ? v : 0;
}

export function rowOf(s: Statement, key: string): StatementRow | undefined {
  return s.rows.find((r) => r.key === key);
}
