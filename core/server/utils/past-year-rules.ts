/**
 * Whether a fiscal year can be a Past Years statements year
 * (docs/spec-past-books.md §8.4), for both labelling and uploading: the typed
 * monthly totals (FD.6), the years already there, and what to read for them.
 */
import { booksStartFrom, booksStartSpecs } from "#core/server/utils/bank";
import { fiscalYearRange } from "#core/shared/finance/reports";
import { monthYear } from "#core/shared/finance/month-totals";
import { startMonthOf } from "#core/server/utils/financial-reports";

export const YEAR_FIELDS = ["id", "year", "scope_key", "source", "state", "closed_at"] as const;

// ── FD.6's typed monthly totals (§8.4) ───────────────────────────────────────

/**
 * Where the board's typed monthly totals are (docs/spec-finance-dashboard.md
 * §6). Only months in use count: a year switched to recorded money has none.
 * The test `past-books-lines.test.ts` › "the FD.6 mirror check" fails when
 * another collection of typed months appears without being named here.
 */
export const TYPED_MONTHS = { collection: "month_totals" } as const;

export function typedMonthsSpec(orgId: string): Record<string, any> {
  return {
    typedMonths: { collection: TYPED_MONTHS.collection, fields: ["id", "month"], filter: { organization: { _eq: orgId }, set_aside_at: { _null: true } }, limit: -1 },
  };
}

/** The fiscal years whose typed monthly totals are in use. */
export const typedYearsOf = (read: Record<string, any[]>, startMonth: number): Set<number> => new Set((read.typedMonths ?? []).map((r) => monthYear(String(r.month), startMonth)));

/** What a past-books write reads beside the gate's: the start, the fiscal year, the years, FD.6's typed months. */
export function yearSpecs(orgId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...booksStartSpecs(orgId),
    fiscalOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month"], filter: { id: { _eq: orgId } }, limit: 1 },
    years: { collection: "past_years", fields: [...YEAR_FIELDS], filter: org, limit: -1 },
    ...typedMonthsSpec(orgId),
  };
}

/**
 * Why a year cannot be made a statements year, or null: no start, a year with
 * no month before the start, a year with typed monthly totals (FD.6), a year
 * that already has another source.
 */
export function yearRefusal(year: number, read: Record<string, any[]>): { status: 409 | 400; reason: string; message: string } | null {
  if (!Number.isInteger(year) || year < 1990 || year > 2100) return { status: 400, reason: "bad_year", message: "Choose a year." };
  const start = booksStartFrom(read);
  if (!start) return { status: 409, reason: "no_start", message: "Choose the day your books start first." };
  if (fiscalYearRange(year, startMonthOf(read.fiscalOrg?.[0])).start >= start) {
    return { status: 409, reason: "after_start", message: `${year} is not before your books start.` };
  }
  const had = (read.years ?? []).find((y) => Number(y.year) === year);
  // A worksheet begun before the months were typed goes on; sharing it is what is refused (setShared).
  if (!had && typedYearsOf(read, startMonthOf(read.fiscalOrg?.[0])).has(year)) return { status: 409, reason: "typed_totals", message: `${year} has monthly totals entered by the board.` };
  if (had && had.source !== "statements") return { status: 409, reason: "other_source", message: `${year} is in Past Years from a reference ledger.` };
  return null;
}
