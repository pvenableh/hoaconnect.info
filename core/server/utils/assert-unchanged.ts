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
 *
 * Who saved: Directus records `user_updated` as whoever's token wrote. The
 * proxy writes with the editor's own token, so that is the editor. A route
 * that writes with the app's token is recorded as the token's user, so such a
 * route calls `noteSave` after its write, and when the row names the token's
 * user the answer names the person in that note instead — or nobody ("Someone
 * else"), never the token's user.
 */
import type { H3Event } from "h3";
import { createItems, readItem, readItems, readMe, updateItems } from "@directus/sdk";
import { sameInstant } from "#core/server/utils/meeting-papers";
import { saveNoteKey, saveNoteMatches, SAVE_NOTE_PREFIX } from "#core/shared/presence/rules";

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
    (readItem as any)(collection, id, { fields: ["date_updated", "user_updated.id", "user_updated.first_name", "user_updated.last_name"] })
  )) as { date_updated?: string | null; user_updated?: Person | string | null } | null;
  const current = row?.date_updated ?? null;
  const sent = expected.date_updated ?? null;
  if (current == null && sent == null) return;
  if (sameInstant(current, sent)) return;
  const u = row && typeof row.user_updated === "object" ? row.user_updated : null;
  const by = await whoSaved(collection, id, u, current);
  const data: ChangedData = { code: "changed", by, at: current };
  throw createError({ statusCode: 409, message: "Someone else changed this while you were editing.", data });
}

interface Person {
  id?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}

const nameOf = (p: Person | null | undefined): string | null =>
  p ? [p.first_name, p.last_name].filter(Boolean).join(" ") || null : null;

let tokenUser: Promise<string | null> | null = null;
/** The app token's own user id, read once per server process; null if it can't be read. */
function tokenUserId(): Promise<string | null> {
  tokenUser ??= (getTypedDirectus() as any)
    .request((readMe as any)({ fields: ["id"] }))
    .then((me: { id?: string } | null) => me?.id ?? null)
    .catch(() => {
      tokenUser = null;
      return null;
    });
  return tokenUser!;
}

async function whoSaved(collection: string, id: string | number, recorded: Person | null, at: string | null): Promise<string | null> {
  const token = recorded?.id ? await tokenUserId() : null;
  if (!token || recorded?.id !== token) return nameOf(recorded);
  try {
    const rows = (await (getTypedDirectus() as any).request(
      (readItems as any)("hoa_presence", {
        filter: { presence_key: { _eq: saveNoteKey(collection, String(id)) } },
        fields: ["beat_at", "user.first_name", "user.last_name"],
        limit: 1,
      })
    )) as Array<{ beat_at?: string | null; user?: Person | null }> | null;
    const note = rows?.[0];
    return note && saveNoteMatches(note.beat_at, at) ? nameOf(note.user) : null;
  } catch {
    return null;
  }
}

/**
 * After a route saves rows with the app's token: note who saved them, so a
 * later 409 on those rows names that person (see above). One `hoa_presence`
 * row per record, keyed `saved|collection|id` and filed under
 * `saved:collection`, so presence reads never see it. At most two writes
 * however many rows; best effort — a failed note only means "Someone else".
 */
export async function noteSave(
  event: H3Event,
  orgId: string | null | undefined,
  collection: string,
  ids: string | number | ReadonlyArray<string | number | null | undefined> | null | undefined
): Promise<void> {
  const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter((v) => v != null && v !== "").map(String))];
  if (!orgId || !list.length) return;
  try {
    const session = await getUserSession(event);
    const userId = session?.user?.id ? String(session.user.id) : "";
    if (!userId) return;
    const directus = getTypedDirectus() as any;
    const beat_at = new Date().toISOString();
    const keys = list.map((id) => saveNoteKey(collection, id));
    const touched = ((await directus.request(
      (updateItems as any)("hoa_presence", { filter: { presence_key: { _in: keys } } }, { user: userId, beat_at }, { fields: ["presence_key"] })
    )) ?? []) as Array<{ presence_key?: string }>;
    const have = new Set(touched.map((r) => r.presence_key));
    const missing = list.filter((id) => !have.has(saveNoteKey(collection, id)));
    if (missing.length) {
      await directus.request(
        (createItems as any)(
          "hoa_presence",
          missing.map((id) => ({
            presence_key: saveNoteKey(collection, id),
            organization: orgId,
            user: userId,
            target_collection: `${SAVE_NOTE_PREFIX}${collection}`,
            target_id: id,
            beat_at,
          }))
        )
      );
    }
  } catch {
    /* best effort */
  }
}
