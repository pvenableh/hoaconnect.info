/**
 * assertUnchanged(collection, id, expected) — the save-time check
 * (docs/plan-inbox-and-presence.md §3.2).
 *
 * An editor sends the `date_updated` it loaded. If the row has changed since,
 * this answers 409 with `data: { code: "changed", by, at }` — `by` is who saved
 * last (a name, or null), `at` when. No `expected` (or no stamp in it) means
 * the caller did not ask for the check, and nothing is read. A row that was
 * never updated (`date_updated` null) matches an expected null.
 *
 * Read with the app's token so the check works whatever the caller may read;
 * it gives away only a name and a time to someone about to write that row.
 * Used by the items proxy and by editors that save through their own routes.
 */
import { readItem } from "@directus/sdk";
import { sameInstant } from "#core/server/utils/meeting-papers";

export interface ExpectedStamp {
  date_updated?: string | null;
}

export interface ChangedData {
  code: "changed";
  by: string | null;
  at: string | null;
}

export async function assertUnchanged(collection: string, id: string | number, expected?: ExpectedStamp | null): Promise<void> {
  if (!expected || !Object.prototype.hasOwnProperty.call(expected, "date_updated")) return;
  const row = (await (getTypedDirectus() as any).request(
    (readItem as any)(collection, id, { fields: ["date_updated", "user_updated.first_name", "user_updated.last_name"] })
  )) as { date_updated?: string | null; user_updated?: { first_name?: string | null; last_name?: string | null } | string | null } | null;
  const current = row?.date_updated ?? null;
  const sent = expected.date_updated ?? null;
  if (current == null && sent == null) return;
  if (sameInstant(current, sent)) return;
  const u = row && typeof row.user_updated === "object" ? row.user_updated : null;
  const by = u ? [u.first_name, u.last_name].filter(Boolean).join(" ") || null : null;
  const data: ChangedData = { code: "changed", by, at: current };
  throw createError({ statusCode: 409, message: "Someone else changed this while you were editing.", data });
}
