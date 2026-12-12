/**
 * People's own time zones, for the times an email states (meeting and vote
 * reminders, the meeting announcement). Kept apart from reminders.ts so the
 * notification path can read them without loading the reminder worker.
 */
import * as sdk from "@directus/sdk";
import { validTimeZone } from "#core/shared/email/recurrence";

type DirectusLike = { request: (op: any) => Promise<any> };

// Looked up at call time, as reminders.ts does, so a test that mocks
// @directus/sdk without readUsers still imports this module.
const readUsers = (...args: unknown[]) => (sdk as any).readUsers(...args);

/**
 * The zones these people chose for themselves (`directus_users.app_prefs
 * .timeZone`, Account › Language and time zone), by user id, when it is a real
 * zone other than `communityZone`. One read for everyone, in chunks of 100 ids;
 * a failed read leaves everyone on the community's clock, never blocks a send.
 */
export async function readMemberTimeZones(
  directus: DirectusLike,
  userIds: Iterable<string>,
  communityZone: string,
): Promise<Record<string, string>> {
  const ids = [...new Set(userIds)].filter(Boolean);
  const out: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 100) {
    let rows: Array<{ id?: unknown; app_prefs?: unknown }> = [];
    try {
      rows =
        ((await directus.request(
          readUsers({ filter: { id: { _in: ids.slice(i, i + 100) } }, fields: ["id", "app_prefs"], limit: -1 }),
        )) as typeof rows) ?? [];
    } catch {
      rows = [];
    }
    if (!Array.isArray(rows)) rows = [];
    for (const r of rows) {
      const own = validTimeZone((r.app_prefs as { timeZone?: unknown } | null)?.timeZone);
      if (r.id && own && own !== communityZone) out[String(r.id)] = own;
    }
  }
  return out;
}
