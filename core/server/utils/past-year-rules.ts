/**
 * Whether a fiscal year can be a Past Years statements year
 * (docs/spec-past-books.md §8.4), for both labelling and uploading: the years
 * already there, and what to read for them. Months the board typed refuse
 * nothing (docs/spec-finance-year-parts.md §2.3).
 */
import { booksStartFrom, booksStartSpecs } from "#core/server/utils/bank";
import { fiscalYearRange } from "#core/shared/finance/reports";
import { startMonthOf } from "#core/server/utils/financial-reports";

export const YEAR_FIELDS = ["id", "year", "scope_key", "source", "state", "closed_at"] as const;

/** What a past-books write reads beside the gate's: the start, the fiscal year, the years. */
export function yearSpecs(orgId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...booksStartSpecs(orgId),
    fiscalOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month"], filter: { id: { _eq: orgId } }, limit: 1 },
    years: { collection: "past_years", fields: [...YEAR_FIELDS], filter: org, limit: -1 },
  };
}

/**
 * Why a year cannot be made a statements year, or null: no start, a year with
 * no month before the start, a year that already has another source.
 */
export function yearRefusal(year: number, read: Record<string, any[]>): { status: 409 | 400; reason: string; message: string } | null {
  if (!Number.isInteger(year) || year < 1990 || year > 2100) return { status: 400, reason: "bad_year", message: "Choose a year." };
  const start = booksStartFrom(read);
  if (!start) return { status: 409, reason: "no_start", message: "Choose the day your books start first." };
  if (fiscalYearRange(year, startMonthOf(read.fiscalOrg?.[0])).start >= start) {
    return { status: 409, reason: "after_start", message: `${year} is not before your books start.` };
  }
  const had = (read.years ?? []).find((y) => Number(y.year) === year);
  if (had && had.source !== "statements") return { status: 409, reason: "other_source", message: `${year} is in Past Years from a reference ledger.` };
  return null;
}
