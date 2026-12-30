/**
 * The Activity page's totals: people, not rows (Earnest's rule, shared/marketing-stats.ts).
 * Counted in Directus with grouped reads, never from the page of events the screen has
 * loaded, so scrolling for more rows cannot change a number.
 */

export const OPENS_NOTE = "Opens are an estimate: mail apps and security scanners open messages, and sometimes click links, on their own.";

/** One grouped row of `hoa_email_activity`: how many events, and how many different addresses. */
export interface EventGroupRow {
  event?: string | null;
  count?: unknown;
  countDistinct?: unknown;
}

export interface ActivityTotals {
  /** Every event ever recorded. Rows, not people. */
  events: number;
  /** People, one each however many events they caused. */
  delivered: number;
  /** An estimate. */
  opened: number;
  clicked: number;
  bounced: number;
  dropped: number;
  spam: number;
  unsubscribed: number;
}

/** "No result yet": sent, with neither a delivery nor a failure reported. Its own number, never counted as either. */
export type NoResultYet = number | null;

/** What the route returns. A part that could not be read is `failed` and never a zero. */
export interface ActivityTotalsResult {
  totals: ActivityTotals | null;
  noResult: NoResultYet;
  failed: { totals: boolean; noResult: boolean };
}

const FIELD_BY_EVENT: Record<string, keyof Omit<ActivityTotals, "events">> = {
  delivered: "delivered",
  open: "opened",
  click: "clicked",
  bounce: "bounced",
  dropped: "dropped",
  spam_report: "spam",
  unsubscribe: "unsubscribed",
  group_unsubscribe: "unsubscribed",
};

/** Directus sends counts as text; `countDistinct` of one field comes back as a number or `{ field: n }`. */
export function numberOf(value: unknown): number {
  if (value && typeof value === "object") return numberOf(Object.values(value as object)[0]);
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Grouped event rows to totals. Unsubscribe and group-unsubscribe are different events
 * but one person can cause both, so they are added: at worst a person is counted twice
 * as having left, which never hides one.
 */
export function totalsFromGroups(rows: readonly EventGroupRow[]): ActivityTotals {
  const totals: ActivityTotals = { events: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0, dropped: 0, spam: 0, unsubscribed: 0 };
  for (const row of rows) {
    totals.events += numberOf(row.count);
    const field = FIELD_BY_EVENT[row.event ?? ""];
    if (field) totals[field] += numberOf(row.countDistinct);
  }
  return totals;
}

/** A rate of people, or null when there is nothing to divide by: "no rate", never 0%. */
export function peopleRate(part: number, whole: number): number | null {
  return whole > 0 ? part / whole : null;
}
