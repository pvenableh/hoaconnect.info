/**
 * The money rows the finances reader is built from (`buildFinances`): the
 * specs and the shaping, shared by the Finances route and by a budget started
 * from last year's spending, so both read income and expenses the same way.
 */
const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** An expense as the reader takes it (`FinExpense`). */
export const FIN_EXPENSE_FIELDS = ["id", "status", "title", "amount", "category", "fund", "paid_date", "expense_date", "vendor", "vendor_ref.id", "vendor_ref.name", "vendor_ref.company", "vendor_ref.hoa_member"];

export function financeRowSpecs(orgId: string) {
  return {
    allocations: {
      collection: "payment_allocations",
      filter: { organization: { _eq: orgId }, kind: { _in: ["payment", "credit", "refund"] } },
      fields: ["kind", "amount", "date", "fund", "payment_request.id", "payment_request.request_type", "transaction.method"],
      limit: -1,
    },
    expenses: {
      collection: "payment_expenses",
      filter: { organization: { _eq: orgId }, status: { _eq: "paid" } },
      fields: FIN_EXPENSE_FIELDS,
      limit: -1,
    },
  };
}

/** The allocation rows as the reader takes them, with each charge's type. */
export function financeAllocations(rows: readonly any[]) {
  const requestTypes = new Map<string, string | null>();
  const allocations = rows.map((a) => {
    const charge = idOf(a.payment_request);
    if (charge) requestTypes.set(charge, a.payment_request?.request_type ?? null);
    return { kind: a.kind, amount: a.amount, date: a.date, fund: idOf(a.fund), payment_request: charge, transaction: a.transaction ?? null };
  });
  return { allocations, requestTypes };
}
