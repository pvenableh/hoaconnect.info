/**
 * The past books helper (docs/spec-past-books.md §15 PB.11, §11). Pure: the
 * inputs are rows a route already read.
 *
 * A helper is a named, **active** member of the community (invited, accepted
 * and active; a grant never creates, invites or emails anyone) given
 * time-limited access to Past Years:
 *
 *   read_note   every past year's rows, summary and compare; notes on rows
 *   suggest     also labels rows as suggestions (`suggested_from: helper`,
 *               the helper named), counted nowhere until an admin, the
 *               President, the Treasurer or the Secretary confirms (a property
 *               manager too, once the board's switch is on; PB.11a)
 *
 * Never: live money, upload, asks, close, share, approvals, rates, owners, or
 * anything outside Past Years. Expires (60 days by default, renewable), taken
 * back at once; every grant, renewal, revoke and helper note is logged under
 * the person's name.
 *
 * Who grants: admins, the President, the Treasurer and the Secretary
 * (`records:keep`); a property manager only once the board turns that on (one
 * key in `hoa_organizations.modules`, off unless set).
 */
import type { Actor } from "../permissions";

export const HELPER_LEVELS = ["read_note", "suggest"] as const;
export type HelperLevel = (typeof HELPER_LEVELS)[number];

export const HELPER_LEVEL_TEXT: Record<HelperLevel, string> = {
  read_note: "Read and note",
  suggest: "Read, note and suggest",
};

/** Days a grant or renewal runs unless the granter chooses otherwise. */
export const DEFAULT_HELPER_DAYS = 60;
export const MAX_HELPER_DAYS = 365;

/** The longest note on a row. */
export const MAX_ROW_NOTE = 2000;

/** Shown, and acknowledged, before every grant. */
export const HELPER_WARNING =
  "A helper sees every past year's bank rows, including other owners' payments and the homes they paid for. Grant this only to someone the board trusts with that.";

/** Who confirms a helper's suggestion (PB.11a): said by the route's refusal and the row. */
export const HELPER_CONFIRM_TEXT =
  "A past books helper suggested this. An admin, the President, the Treasurer or the Secretary confirms it (a property manager too, if the board allows).";

/** A suggestion a helper made that nobody has confirmed: any such line on a row. */
export const isOpenHelperSuggestion = (line: { suggestedFrom?: string | null; confirmed?: boolean }): boolean =>
  line.suggestedFrom === "helper" && !line.confirmed;

/** The board's switch: may a property manager grant helpers? Off unless set. */
export const MANAGER_PAST_HELPERS_KEY = "managers_may_grant_past_helpers";

export function managersMayGrantHelpers(modules: unknown): boolean {
  return !!modules && typeof modules === "object" && (modules as Record<string, unknown>)[MANAGER_PAST_HELPERS_KEY] === true;
}

/** Who may grant, renew and take back a helper's access, and confirm a helper's suggestion. */
export function canGrantHelpers(input: {
  isAdmin: boolean;
  offices: readonly Actor[];
  caps: readonly string[];
  /** An active Property Manager membership. */
  manager: boolean;
  modules: unknown;
}): boolean {
  return (
    input.isAdmin ||
    input.offices.includes("board_president") ||
    input.caps.includes("records:keep") ||
    (input.manager && managersMayGrantHelpers(input.modules))
  );
}

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id ?? null) as string | null) : String(v));

export type HelperStatus = "active" | "expired" | "revoked" | "inactive_member";

/**
 * Where a grant stands now. A grant whose member is no longer active (or no
 * longer the login it was made for) reads nothing, as an expired one does.
 */
export function helperStatus(
  grant: { revoked_at?: string | null; expires_at?: string | null; member?: unknown; user?: unknown },
  members: readonly any[],
  now: Date,
): HelperStatus {
  if (grant.revoked_at) return "revoked";
  if (!grant.expires_at || new Date(grant.expires_at).getTime() <= now.getTime()) return "expired";
  const m = members.find((x) => String(x?.id) === idOf(grant.member));
  if (!m || m.status !== "active" || !idOf(m.user) || idOf(m.user) !== idOf(grant.user)) return "inactive_member";
  return "active";
}

/** The caller's grant that holds now, or null. The newest wins if several do. */
export function activeHelperGrant<G extends { user?: unknown; expires_at?: string | null; revoked_at?: string | null; member?: unknown }>(
  grants: readonly G[],
  userId: string,
  members: readonly any[],
  now: Date,
): G | null {
  const mine = grants
    .filter((g) => idOf(g.user) === userId && helperStatus(g, members, now) === "active")
    .sort((a, b) => String(b.expires_at).localeCompare(String(a.expires_at)));
  return mine[0] ?? null;
}

export type GrantRefusal = "not_found" | "not_active" | "no_login" | "already_helper";

export const GRANT_REFUSAL_TEXT: Record<GrantRefusal, string> = {
  not_found: "That person is not a member of this community.",
  not_active: "Only an active member can be a helper. Invite them first; once they have accepted and are active, grant access here.",
  no_login: "That member has no login yet. Invite them first; once they have accepted and are active, grant access here.",
  already_helper: "That member is already a helper. Renew their access instead.",
};

/**
 * Why a member cannot be granted, or null. An invitation not yet accepted
 * (pending), an archived or inactive membership, or one with no login is
 * refused: a grant never invites anyone.
 */
export function grantRefusal(member: any | undefined, grants: readonly any[], members: readonly any[], now: Date): GrantRefusal | null {
  if (!member) return "not_found";
  if (member.status !== "active") return "not_active";
  if (!idOf(member.user)) return "no_login";
  const held = grants.some((g) => idOf(g.member) === String(member.id) && helperStatus(g, members, now) === "active");
  return held ? "already_helper" : null;
}

/** The number of days asked for, or the default; null when out of range. */
export function helperDays(raw: unknown): number | null {
  if (raw == null || raw === "") return DEFAULT_HELPER_DAYS;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= MAX_HELPER_DAYS ? n : null;
}

export const expiryFrom = (now: Date, days: number): string => new Date(now.getTime() + days * 86_400_000).toISOString();
