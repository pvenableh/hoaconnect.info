const COLLECTION_RULES_AND_START_DATE = [
  "late_fee_enabled",
  "late_fee_amount",
  "late_fee_kind",
  "late_fee_repeat",
  "late_fee_cap",
  "payment_grace_period_days",
  "allocation_order",
  "late_fee_percent",
  "interest_enabled",
  "interest_rate",
  "interest_rate_history",
  "late_fee_history",
  "collection_rules_preset",
  "books_start_date",
] as const;

/**
 * Fields the HOA Admin policy may not write on rules that stay (package 4.1,
 * docs/spec-payments-desk.md §3.1): each is written only by a route, on the
 * app's token, after its own checks. `add` is a field the rule must have.
 *
 * Read by the 4.1 script (scripts/lib/desk-fields.ts) and by
 * scripts/setup-directus-permissions.ts, so a re-run does not reopen them.
 *
 * Pure: no Directus.
 */
export const ADMIN_SHUT_FIELDS: Readonly<
  Record<string, Partial<Record<"create" | "update", { shut: readonly string[]; add?: readonly string[] }>>>
> = {
  // Dues rates: the dues wizard's route (§4.4). Address and account number:
  // the import and unit routes (spec-payments-onboarding §9).
  hoa_units: {
    create: { shut: ["dues_rate", "address", "account_number"] },
    update: { shut: ["dues_rate", "address", "account_number"] },
  },
  // Collection rules: PATCH /api/org/money/collection-rules (D-47). The start
  // date: PUT /api/org/money/opening (D-72). The go-live marks: the payments
  // launch route (spec-payments-onboarding §5.4).
  hoa_organizations: {
    create: { shut: [...COLLECTION_RULES_AND_START_DATE, "payments_launch"] },
    update: { add: ["returned_payment_fee"], shut: [...COLLECTION_RULES_AND_START_DATE, "payments_launch"] },
  },
  // Opening balances and the accounting class: routes (D-50, D-72).
  finance_funds: {
    create: { shut: ["opening_balance", "opening_balance_date", "accounting_class"] },
    update: { shut: ["opening_balance", "opening_balance_date", "accounting_class"] },
  },
  // Naming a payer, the home, the payout, a refunded fee: routes.
  payment_transactions: {
    create: { shut: ["unit", "unidentified", "assigned_at", "assigned_by", "fee_refunded", "payout"] },
    update: { shut: ["unit", "unidentified", "assigned_at", "assigned_by", "fee_refunded", "payout"] },
  },
  // Uploaded statement rows: the past-books routes (spec-past-books §3).
  bank_transactions: {
    create: { shut: ["payout", "source", "statement_import", "running_balance"] },
    update: { shut: ["payout", "source", "statement_import", "running_balance"] },
  },
};
