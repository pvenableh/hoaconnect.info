/**
 * The payment-options flag (docs/spec-payment-options.md §2.7). Off until the
 * schema is applied: Directus answers 403 for a field that is not there, so no
 * route may name a new field while this is false.
 */
export function paymentOptionsOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.PAYMENT_OPTIONS === "1";
}
