/**
 * Who made a row (docs/spec-quickbooks-push.md §2.4). Pure.
 *
 * `origin` is stamped by whoever first handles the row: the mirror writes
 * `quickbooks`, the push planner writes `app` when it queues it. Reads use
 * `originOf`, so nothing waits on the stamp:
 * the stored value, else `quickbooks` when `source` is `quickbooks` or the
 * intent id starts `qbo_`, else `app` when dated on or after `push_from`,
 * else null (from before the link).
 */

export type Origin = "app" | "quickbooks";

export interface OriginRow {
  origin?: unknown;
  source?: unknown;
  stripe_payment_intent_id?: unknown;
  /** The row's day; else `received_on`, else `date_created` is read. */
  day?: string | null;
  received_on?: string | null;
  date_created?: string | null;
}

const dayOf = (d: unknown): string | null => (typeof d === "string" && d.length >= 10 ? d.slice(0, 10) : null);

/** The day a row is dated by: `day`, else `received_on`, else `date_created`. */
export const originDay = (row: OriginRow): string | null => dayOf(row.day) ?? dayOf(row.received_on) ?? dayOf(row.date_created);

export function originOf(row: OriginRow, link: { push_from?: string | null } | null | undefined): Origin | null {
  if (row.origin === "app" || row.origin === "quickbooks") return row.origin;
  if (row.source === "quickbooks") return "quickbooks";
  if (typeof row.stripe_payment_intent_id === "string" && row.stripe_payment_intent_id.startsWith("qbo_")) return "quickbooks";
  const from = dayOf(link?.push_from);
  const day = originDay(row);
  if (from && day && day >= from) return "app";
  return null;
}
