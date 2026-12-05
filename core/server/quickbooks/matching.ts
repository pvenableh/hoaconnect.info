/**
 * What the matching and fund-mapping routes share (docs/spec-quickbooks.md §4,
 * build step 10): the link a map belongs to, the refusal for a frozen or
 * missing link, and the one-batch reads.
 *
 * The maps are the sync worker's (sync.ts `readContext`): a customer counts
 * only when `status = confirmed` with a member, a fund-map row keys on
 * `kind:qbo_id` and a null fund is Operating. These routes write exactly
 * those fields; `needs_backfill` is what makes the next pass mirror a
 * customer's held history.
 *
 * Browsers get names and ids only: no email, phone or QuickBooks address.
 */
import { refId } from "#core/server/quickbooks/oauth";

export type MapLinkState =
  | { state: "live"; link: Record<string, any> }
  | { state: "frozen"; link: Record<string, any> }
  | { state: "none" };

/** The community's one link that is not frozen; else its newest frozen one (rows are kept, read-only); else none. */
export function mapLinkOf(links: ReadonlyArray<Record<string, any>>): MapLinkState {
  const live = links.find((l) => l.status !== "frozen");
  if (live) return { state: "live", link: live };
  const frozen = [...links].sort((a, b) => String(b.date_created ?? "").localeCompare(String(a.date_created ?? "")))[0];
  return frozen ? { state: "frozen", link: frozen } : { state: "none" };
}

/** 409 for a write with no link to write to: `not_connected`, or `link_frozen` once disconnected or replaced. */
export function refuseNoWritableLink(s: MapLinkState): asserts s is Extract<MapLinkState, { state: "live" }> {
  if (s.state === "live") return;
  if (s.state === "frozen") {
    throw createError({
      statusCode: 409,
      statusMessage: "This QuickBooks connection has ended; its matches and fund mapping are read-only.",
      data: { reason: "link_frozen" },
    });
  }
  throw createError({ statusCode: 409, statusMessage: "QuickBooks is not connected.", data: { reason: "not_connected" } });
}

/** 409 for a read with no link at all. */
export function refuseNoLink(s: MapLinkState): asserts s is Exclude<MapLinkState, { state: "none" }> {
  if (s.state === "none") {
    throw createError({ statusCode: 409, statusMessage: "QuickBooks is not connected.", data: { reason: "not_connected" } });
  }
}

export const badRequest = (message: string, reason: string, extra: Record<string, unknown> = {}): never => {
  throw createError({ statusCode: 400, statusMessage: message, data: { reason, ...extra } });
};

/** A member's display name, from the fields the routes read. */
export const memberName = (m: Record<string, any>): string => [m.first_name, m.last_name].filter(Boolean).join(" ").trim() || "Member";

export const REQUEST_TYPES = ["monthly_dues", "assessment", "late_fee", "other"] as const;
export type MapRequestType = (typeof REQUEST_TYPES)[number];

export { refId };
