/**
 * The one category list (docs/plan-finance-dashboard.md §3.3,
 * docs/spec-finance-dashboard.md §4): the expense form, the schema script, the
 * budget and the Finances page read it from here.
 *
 * The keys are what `payment_expenses.category`, `hoa_vendors.default_category`
 * and an expense `budget_lines.category` store. `hoa_vendors.category` is a
 * different list: the vendor's trade.
 *
 * Pure: no Directus.
 */

/** In the order the pickers show them. The six older keys are kept. */
export const EXPENSE_CATEGORY_KEYS = [
  "insurance",
  "landscaping",
  "utilities",
  "maintenance",
  "management",
  "professional",
  "admin",
  "taxes_licenses",
  "bank_fees",
  "loan_interest",
  "reserve_projects",
  "amenities",
  "other",
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORY_KEYS)[number];

const LABELS: Record<ExpenseCategory, string> = {
  insurance: "Insurance",
  landscaping: "Landscaping and grounds",
  utilities: "Utilities",
  maintenance: "Repairs and maintenance",
  management: "Management",
  professional: "Legal and professional",
  admin: "Administration",
  taxes_licenses: "Taxes and licenses",
  bank_fees: "Bank and processing fees",
  loan_interest: "Loan interest",
  reserve_projects: "Reserve projects",
  amenities: "Amenities",
  other: "Other",
};

export const EXPENSE_CATEGORIES: ReadonlyArray<{ key: ExpenseCategory; label: string }> = EXPENSE_CATEGORY_KEYS.map((key) => ({
  key,
  label: LABELS[key],
}));

/** The categories an expense line that names a loan may carry (docs/plan-loan-tracking.md §4.1). */
export const LOAN_EXPENSE_CATEGORIES: readonly ExpenseCategory[] = ["loan_interest", "bank_fees"];

/** A row with no category, or one this list does not know, reads as "Other". */
export function expenseCategoryLabel(key: string | null | undefined): string {
  return LABELS[key as ExpenseCategory] ?? LABELS.other;
}

/**
 * How money in is grouped for display (spec §2): the charge's `request_type`,
 * or "credit" for money with no charge. Owners see Fees as one figure; the
 * board may show its types apart. An income `budget_lines.category` is a group
 * key.
 */
export const INCOME_GROUPS = [
  { key: "dues", label: "Dues", types: ["monthly_dues"] },
  { key: "assessments", label: "Assessments", types: ["assessment"] },
  { key: "fees", label: "Fees", types: ["late_fee", "interest", "collection_cost", "fine"] },
  { key: "past_balances", label: "Past balances", types: ["balance_forward"] },
  { key: "paid_ahead", label: "Paid ahead", types: ["credit"] },
  { key: "other", label: "Other", types: ["other"] },
] as const;

export type IncomeGroup = (typeof INCOME_GROUPS)[number]["key"];

/** The group a request type falls in; an unknown or missing one is "other". */
export function incomeGroupOf(type: string | null | undefined): IncomeGroup {
  return INCOME_GROUPS.find((g) => (g.types as readonly string[]).includes(type ?? ""))?.key ?? "other";
}

/**
 * Income keys of a Past Years line (docs/spec-past-books.md §5), each mapped to
 * an income group so a past year reads in the live reader's shape.
 * `bank_interest` is interest the bank paid, not the charge type `interest`
 * (interest charged to an owner, a fee): the different key keeps them apart.
 * Paid ahead is not income of the past year and has no key here.
 */
export const PAST_INCOME_KEYS = ["dues", "assessment", "late_fee", "bank_interest", "other_income"] as const;

export type PastIncomeKey = (typeof PAST_INCOME_KEYS)[number];

export const PAST_INCOME: ReadonlyArray<{ key: PastIncomeKey; label: string; group: IncomeGroup }> = [
  { key: "dues", label: "Dues", group: "dues" },
  { key: "assessment", label: "Assessments", group: "assessments" },
  { key: "late_fee", label: "Late fees", group: "fees" },
  { key: "bank_interest", label: "Interest earned", group: "other" },
  { key: "other_income", label: "Other income", group: "other" },
];

/** The income group of a past line's key; an unknown key is "other". */
export function pastIncomeGroupOf(key: string | null | undefined): IncomeGroup {
  return PAST_INCOME.find((k) => k.key === key)?.group ?? "other";
}

/** The income keys an owner's payment line may carry (the rate's stream picks one). */
export const OWNER_PAYMENT_KEYS = ["dues", "assessment", "late_fee"] as const satisfies readonly PastIncomeKey[];
