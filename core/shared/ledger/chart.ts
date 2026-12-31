/**
 * The fund ledger's chart of accounts (docs/spec-fund-ledger.md §3, package L.1).
 *
 * Fixed, in code. Boards never edit it; an accountant may rename lines for
 * reports through `ledger_account_labels`, but keys never change.
 *
 * Pure: no Directus, no Nuxt, no clock.
 */
import type { ExpenseCategory } from "../finance/categories";

export type AccountType =
  | "asset"
  | "contra-asset"
  | "liability"
  | "fund balance"
  | "income"
  | "contra-income"
  | "expense";

/** A reference a line on the account must carry (spec §2, `ledger_lines`). */
export type LineReference = "bank_account" | "counter_fund" | "charge" | "member";

export interface LedgerAccount {
  code: AccountCode;
  /** The name as the spec writes it; `1000`, `1200`, `1210`, `2200`, `2210` add the bank or fund name in reports. */
  name: string;
  type: AccountType;
  /** References every line on this account carries. */
  per: readonly LineReference[];
  /** True when only an adjusting entry (L33, and the board's L37 for `2000`) may use it. */
  adjustingOnly: boolean;
  /** The line it feeds in the report of cash receipts and expenditures (spec-month-close §6.1); null when none. */
  cashClass: string | null;
  /** Form 1120-H tag, kept for later (plan §7 call 8). */
  tax1120H: string | null;
}

export const ACCOUNT_CODES = [
  "1000",
  "1050",
  "1060",
  "1100",
  "1150",
  "1190",
  "1200",
  "1210",
  "1300",
  "2000",
  "2010",
  "2100",
  "2110",
  "2200",
  "2210",
  "2300",
  "2400",
  "3000",
  "3100",
  "3200",
  "4000",
  "4010",
  "4100",
  "4110",
  "4120",
  "4130",
  "4150",
  "4200",
  "4300",
  "4900",
  "5000",
  "5010",
  "5020",
  "5030",
  "5040",
  "5050",
  "5060",
  "5070",
  "5080",
  "5090",
  "5100",
  "5110",
  "5120",
] as const;

export type AccountCode = (typeof ACCOUNT_CODES)[number];

const a = (
  code: AccountCode,
  name: string,
  type: AccountType,
  per: readonly LineReference[],
  adjustingOnly: boolean,
  cashClass: string | null,
  tax1120H: string | null = null,
): LedgerAccount => ({ code, name, type, per, adjustingOnly, cashClass, tax1120H });

/** The accounts, in the spec's order; `5120` came with loans (docs/plan-loan-tracking.md §5.5). */
export const CHART: readonly LedgerAccount[] = [
  a("1000", "Cash", "asset", ["bank_account"], false, "cash"),
  a("1050", "Payments not yet deposited", "asset", [], false, "cash"),
  a("1060", "Stripe in transit", "asset", [], false, "cash"),
  a("1100", "Owners' receivable", "asset", ["charge", "member"], false, null),
  a("1150", "Disputed payments held by Stripe", "asset", [], false, null),
  a("1190", "Allowance for uncollectible assessments", "contra-asset", [], true, null),
  a("1200", "Due from fund", "asset", ["counter_fund"], false, null),
  a("1210", "Loan to fund", "asset", ["counter_fund"], false, null),
  a("1300", "Prepaid expenses", "asset", [], true, null),
  a("2000", "Accounts payable", "liability", [], true, null),
  a("2010", "Accrued expenses", "liability", [], true, null),
  a("2100", "Paid ahead (prepaid assessments)", "liability", ["member"], false, null),
  a("2110", "Unidentified money", "liability", [], false, null),
  a("2200", "Due to fund", "liability", ["counter_fund"], false, null),
  a("2210", "Loan from fund", "liability", ["counter_fund"], false, null),
  a("2300", "Loans payable (bank)", "liability", [], false, null),
  a("2400", "Assessments received in advance — reserve (contract liability)", "liability", [], true, null),
  a("3000", "Fund balance", "fund balance", [], false, null),
  a("3100", "Transfers between funds", "fund balance", [], false, "transfers"),
  a("3200", "Surplus returned to owners", "fund balance", [], false, "refunds"),
  a("4000", "Regular assessments", "income", [], false, "receipts: assessments", "member assessment"),
  a("4010", "Special assessments", "income", [], false, "receipts: special assessments", "member assessment"),
  a("4100", "Late fees", "income", [], false, "receipts: fees", "member other"),
  a("4110", "Interest charged to owners", "income", [], false, "receipts: fees", "member other"),
  a("4120", "Fines", "income", [], false, "receipts: fees", "member other"),
  a("4130", "Collection costs charged", "income", [], false, "receipts: fees", "member other"),
  a("4150", "Processing fees paid by owners", "income", [], false, "receipts: fees", "member other"),
  a("4200", "Interest earned", "income", [], false, "receipts: interest", "investment"),
  a("4300", "Other income", "income", [], false, "receipts: other", "non-member"),
  a("4900", "Waivers and write-offs", "contra-income", [], false, null),
  a("5000", "Insurance", "expense", [], false, "insurance"),
  a("5010", "Landscaping and grounds", "expense", [], false, "lawn care"),
  a("5020", "Utilities", "expense", [], false, "refuse and utilities"),
  a("5030", "Repairs and maintenance", "expense", [], false, "building maintenance"),
  a("5040", "Management", "expense", [], false, "professional and management fees"),
  a("5050", "Legal and professional", "expense", [], false, "professional and management fees"),
  a("5060", "Administration", "expense", [], false, "administration and salaries"),
  a("5070", "Taxes and licenses", "expense", [], false, "taxes"),
  a("5080", "Bank and processing fees", "expense", [], false, "administration and salaries"),
  a("5090", "Reserve projects", "expense", [], false, "reserves (capital and deferred maintenance)"),
  a("5100", "Amenities", "expense", [], false, "recreation"),
  a("5110", "Other", "expense", [], false, "other"),
  a("5120", "Loan interest", "expense", [], false, "other"),
];

const BY_CODE = new Map<string, LedgerAccount>(CHART.map((acc) => [acc.code, acc]));

export function isAccountCode(code: string): code is AccountCode {
  return BY_CODE.has(code);
}

export function accountOf(code: string): LedgerAccount {
  const acc = BY_CODE.get(code);
  if (!acc) throw new Error(`Unknown ledger account ${code}`);
  return acc;
}

/** Accounts an adjusting entry may never use (spec §4 L33, spec-month-close §5). */
export const ADJUSTING_FORBIDDEN: readonly AccountCode[] = ["1000", "1050", "1060", "1100", "2100"];

/** The due-to / due-from pairs the writer checks (spec §2 invariants). */
export const COUNTER_FUND_ACCOUNTS: readonly AccountCode[] = ["1200", "1210", "2200", "2210"];

/** Income, contra-income and expense accounts, and 3100/3200: what the year's closing entry brings to `3000` (L34). */
export function closesAtYearEnd(code: AccountCode): boolean {
  const t = accountOf(code).type;
  return t === "income" || t === "contra-income" || t === "expense" || code === "3100" || code === "3200";
}

/**
 * Each expense category key → its 5000-series account, paired by name (spec
 * §3): a new category never moves another's code.
 */
export const EXPENSE_ACCOUNT_BY_CATEGORY: Readonly<Record<ExpenseCategory, AccountCode>> = {
  insurance: "5000",
  landscaping: "5010",
  utilities: "5020",
  maintenance: "5030",
  management: "5040",
  professional: "5050",
  admin: "5060",
  taxes_licenses: "5070",
  bank_fees: "5080",
  reserve_projects: "5090",
  amenities: "5100",
  other: "5110",
  loan_interest: "5120",
};

/**
 * The expense account of a category key. A missing or unknown key reads as
 * "other" (5110), the same rule `expenseCategoryLabel` keeps for display.
 */
export function expenseAccountFor(category: string | null | undefined): AccountCode {
  return EXPENSE_ACCOUNT_BY_CATEGORY[category as ExpenseCategory] ?? "5110";
}

/** `payment_requests.request_type` values. */
export type ChargeType =
  | "monthly_dues"
  | "assessment"
  | "late_fee"
  | "interest"
  | "fine"
  | "collection_cost"
  | "other"
  | "balance_forward";

/** Charge type → income account (spec §3). `balance_forward` is part of the opening entry (L28), never income. */
export const INCOME_ACCOUNT_BY_CHARGE_TYPE: Readonly<Record<Exclude<ChargeType, "balance_forward">, AccountCode>> = {
  monthly_dues: "4000",
  assessment: "4010",
  late_fee: "4100",
  interest: "4110",
  fine: "4120",
  collection_cost: "4130",
  other: "4300",
};

export function incomeAccountFor(type: ChargeType): AccountCode {
  if (type === "balance_forward") throw new Error("balance_forward charges are part of the opening entry (L28), never income");
  const code = INCOME_ACCOUNT_BY_CHARGE_TYPE[type];
  if (!code) throw new Error(`Unknown charge type ${String(type)}`);
  return code;
}
