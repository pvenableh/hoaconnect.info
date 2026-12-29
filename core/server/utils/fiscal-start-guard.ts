/**
 * The month a fiscal year starts in decides which months a shared past year
 * holds (docs/spec-finance-year-parts.md §4.2): moving it would show owners
 * months nobody shared, and take back others. So it stays put while any past
 * year is shared (409 `year_shared`). Called by the items proxy, which is how
 * Settings saves it. Nothing is read unless the write carries the field.
 */
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { startMonthOf } from "#core/server/utils/financial-reports";

export async function assertFiscalStartFree(collection: string, operation: string, id: unknown, data: unknown): Promise<void> {
  if (collection !== "hoa_organizations" || operation !== "update" || typeof id !== "string") return;
  if (!data || typeof data !== "object" || !("fiscal_year_start_month" in data)) return;
  const read = (await readItemsBatch({
    org: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month"], filter: { id: { _eq: id } }, limit: 1 },
    shared: { collection: "past_years", fields: ["id", "year"], filter: { organization: { _eq: id }, shared_at: { _nnull: true }, unshared_at: { _null: true } }, sort: ["year"], limit: -1 },
  })) as Record<string, any[]>;
  if (!read.shared?.length || startMonthOf(read.org?.[0]) === startMonthOf(data as { fiscal_year_start_month?: unknown })) return;
  const message = `Owners see ${read.shared.map((y) => y.year).join(", ")} from Past Years. Unshare first: a new fiscal year start would change which months they see.`;
  throw createError({ statusCode: 409, message, data: { reason: "year_shared" } });
}
