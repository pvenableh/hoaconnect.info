/**
 * The Users page's "last seen" line for one sign-in.
 *
 * `lookup` is the page's read of `/api/hoa/accounts-last-access`:
 * - `"loading"` while it runs,
 * - `null` when it failed (we do not know, so say nothing rather than "Never"),
 * - the map of user id → `last_access` once it answers.
 *
 * A sign-in the map lists with no `last_access` has never signed in; a user id
 * the map does not list (no sign-in linked, or not returned) says nothing.
 */
export type LastSeen =
  | { kind: "loading" }
  | { kind: "unknown" }
  | { kind: "never"; label: string }
  | { kind: "seen"; label: string; iso: string };

const DAY = 24 * 60 * 60 * 1000;

function dayStart(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function lastSeen(
  lookup: "loading" | null | Record<string, string | null>,
  userId: string | null | undefined,
  now: Date = new Date(),
): LastSeen {
  if (lookup === "loading") return { kind: "loading" };
  if (!lookup || !userId || !(userId in lookup)) return { kind: "unknown" };
  const iso = lookup[userId];
  if (!iso) return { kind: "never", label: "Never signed in" };
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return { kind: "unknown" };
  // Calendar days, not 24-hour spans: 11 pm yesterday is "yesterday" at 1 am.
  const days = Math.round((dayStart(now) - dayStart(at)) / DAY);
  let when: string;
  if (days <= 0) when = "today";
  else if (days === 1) when = "yesterday";
  else if (days < 7) when = `${days} days ago`;
  else
    when = at.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    });
  return { kind: "seen", label: `Last seen ${when}`, iso };
}
