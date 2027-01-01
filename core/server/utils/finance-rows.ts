/**
 * The money rows the finances reader is built from (`buildFinances`): the
 * specs and the shaping, shared by the Finances route and by a budget started
 * from last year's spending, so both read income and expenses the same way.
 * `transactions` are the online payments whose fees the community covered
 * (docs/spec-payout-clarity.md §6.2): `coveredFeesOf` turns them into spending.
 */
import { coveredFeeTxSpec, coveredFeeEntries, type CoveredFeeEntry } from "#core/shared/reporting/covered-fees";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** An expense as the reader takes it (`FinExpense`). */
export const FIN_EXPENSE_FIELDS = ["id", "status", "title", "amount", "category", "fund", "paid_date", "expense_date", "vendor", "vendor_ref.id", "vendor_ref.name", "vendor_ref.company", "vendor_ref.hoa_member"];

/** The months an expense covers, once the schema has them (`pnpm add:covered-months`). */
export const COVERS_FIELDS = ["covers_from", "covers_to"] as const;
export const coversFields = (): string[] => {
  const live = liveFieldsOf("payment_expenses", COVERS_FIELDS);
  return live.length === COVERS_FIELDS.length ? live : [];
};

/** The same fields for a write; refused until the schema has them. */
export function requireCoversFields(): string[] {
  const live = coversFields();
  if (!live.length) throw createError({ statusCode: 409, message: "The months a payment covers can't be saved yet.", data: { reason: "not_ready" } });
  return live;
}

export function financeRowSpecs(orgId: string) {
  return {
    allocations: {
      collection: "payment_allocations",
      filter: { organization: { _eq: orgId }, kind: { _in: ["payment", "credit", "refund"] } },
      fields: ["kind", "amount", "date", "fund", "payment_request.id", "payment_request.request_type", "transaction.method", "transaction.status", "transaction.livemode"],
      limit: -1,
    },
    expenses: {
      collection: "payment_expenses",
      filter: { organization: { _eq: orgId }, status: { _eq: "paid" } },
      fields: [...FIN_EXPENSE_FIELDS, ...coversFields()],
      limit: -1,
    },
    // Counted online payments with Stripe's fee known (§2.2): the same read fund balances take.
    transactions: coveredFeeTxSpec(orgId),
  };
}

/** The fees the community covered, as Finances' spending (Operating's, `bank_fees`, the payment's day). */
export function coveredFeesOf(rows: readonly any[] | null | undefined, opts: { operatingFundId: string | null; timeZone: string }): CoveredFeeEntry[] {
  return coveredFeeEntries((rows ?? []) as any[], opts);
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
