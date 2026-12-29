/**
 * Past rows and live readers (docs/spec-past-books.md §1, §3). Pure.
 *
 *   - Rule 1: past is a date, not a source. A row dated before the books'
 *     start is the Past Years worksheet's, whoever brought it in. The start is
 *     `books_start_date`, else the draft opening's day. An uploaded statement
 *     row (`source: upload`) is never a feed row, at any date.
 *   - Rule 2: every read of `bank_transactions` outside Past Years adds
 *     `FEED_ONLY`, so a new reader cannot forget it.
 *   - An account kept from uploaded statements (`status: statements`) never
 *     shows a balance, a trend, a holding or a deposit destination.
 */
import { openingOf } from "../money/opening";

/**
 * Leaves out uploaded statement rows. Spread into a filter (`{ ...org,
 * ...FEED_ONLY }`) or push into an `_and`. A null source reads as `plaid` (the
 * field's default).
 */
export const FEED_ONLY = Object.freeze({ _or: [{ source: { _null: true } }, { source: { _eq: "plaid" } }] }) as { _or: Array<Record<string, unknown>> };

/** An uploaded statement row. */
export const isUploadedRow = (row: { source?: unknown } | null | undefined): boolean => row?.source === "upload";

/** An account kept from uploaded statements. */
export const isStatementsAccount = (a: { status?: unknown } | null | undefined): boolean => a?.status === "statements";

/** The reads that give the books' start; spread into a batch (`readItemsBatch`). */
export function booksStartSpecs(orgId: string) {
  return {
    startOrg: { collection: "hoa_organizations", fields: ["id", "books_start_date"], filter: { id: { _eq: orgId } }, limit: 1 },
    startOpening: { collection: "books_openings", fields: ["id", "state", "statement_lines"], filter: { organization: { _eq: orgId } }, limit: 1 },
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The start (YYYY-MM-DD) from `booksStartSpecs`' rows; null when the community has chosen none. */
export function booksStartFrom(read: Record<string, readonly any[] | undefined>): string | null {
  const set = read.startOrg?.[0]?.books_start_date ?? null;
  const day = openingOf(read.startOpening?.[0] ?? null, set)?.startDate ?? (set ? String(set).slice(0, 10) : null);
  return day && DAY.test(day) ? day : null;
}

/** Rule 1 as a bank-row filter: what Past Years' worksheet reads. */
export const pastRowsFilter = (start: string | null) => (start ? { _or: [{ source: { _eq: "upload" } }, { date: { _lt: start } }] } : { source: { _eq: "upload" } });

/** Rule 1: an uploaded row always; a feed row when dated before `start`. */
export function isBeforeStart(row: { source?: unknown; date?: unknown } | null | undefined, start: string | null): boolean {
  if (!row) return false;
  if (isUploadedRow(row)) return true;
  return !!start && !!row.date && String(row.date).slice(0, 10) < start;
}
