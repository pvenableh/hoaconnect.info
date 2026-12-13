/**
 * How much money still needs a name (docs/spec-payments-desk.md §18.1): one
 * read the Payments tab, the collections desk, Bank and Reports add to their
 * own batch.
 */
import { unidentifiedTotals } from "#core/shared/money/unidentified";

export const unidentifiedSpec = (orgId: string) => ({
  collection: "payment_transactions",
  fields: ["id", "amount"],
  filter: { organization: { _eq: orgId }, unidentified: { _eq: true }, status: { _eq: "succeeded" } },
  limit: -1,
});

/** `{ count, amount }` in dollars, or null when every payment has a name. */
export function needsNameOf(rows: Array<{ amount?: unknown }> | undefined): { count: number; amount: number } | null {
  const t = unidentifiedTotals(rows);
  return t.count ? { count: t.count, amount: t.cents / 100 } : null;
}
