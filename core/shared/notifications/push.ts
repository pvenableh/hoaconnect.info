/**
 * Web-push payload rules — pure, no browser and no server APIs.
 *
 * Push is the BELL'S mobile twin, not the email's. The durable record is the
 * Directus notification row; push is a best-effort tap on the shoulder that the
 * row already guarantees. So a push is gated by the same per-category `_bell`
 * preference as the bell itself (see `bellAllowed`) — a member who silenced
 * announcement *emails* to keep their inbox quiet still gets the announcement
 * push, which is what "turn off emails, keep notifications" is supposed to mean.
 *
 * Notifications in HOA Connect are org-scoped: a member can belong to several
 * communities, so every payload carries which one it came from and every link
 * is org-scoped. A push that just said "New announcement" would be useless to
 * someone in three buildings.
 */
import { bellAllowed, type NotificationCategory, type NotificationPreferences } from "./preferences";

/**
 * A push service rejects an over-large payload outright, and the ~4KB limit is
 * on the ENCRYPTED body, so the plaintext budget is smaller. Titles and bodies
 * come from user-authored content (announcement subjects, task titles), so they
 * have to be bounded rather than trusted.
 */
export const PUSH_TITLE_MAX = 80;
export const PUSH_BODY_MAX = 300;

export interface PushOrgContext {
  id: string;
  slug: string;
  name?: string | null;
}

export interface PushPayload {
  title: string;
  body: string;
  /** Where a tap lands. Org-scoped; absolute once an origin is known. */
  url: string;
  /** Collapse key — a newer push for the same item replaces the older one. */
  tag?: string;
  /**
   * Authoritative unread count, when the caller knows it. (Named `badgeCount`
   * because the Notification API's own `badge` is the monochrome ICON url — the
   * worker reads this, never `badge`, for the app-icon number.)
   */
  badgeCount?: number;
  /** Buttons on the notification. Each `url` is where tapping that button lands. */
  actions?: PushAction[];
  org?: PushOrgContext;
}

/** A notification button as it travels in the payload (the worker maps `action` → `url`). */
export interface PushAction {
  action: string;
  title: string;
  url: string;
}

/**
 * A button before its link is resolved. `path` is org-relative like the
 * notification's own; `root` marks a path that is NOT under `/{slug}` (an API
 * route such as the meeting's calendar file).
 */
export interface PushActionInput {
  action: string;
  title: string;
  path: string;
  root?: boolean;
}

/** Most platforms show two; the spec's `Notification.maxActions` is often 2 on Android. Keep the payload to that. */
export const PUSH_ACTIONS_MAX = 2;
export const PUSH_ACTION_TITLE_MAX = 24;

/**
 * May we push this category to this member? Same answer as the bell, by design
 * — if the row is going to be written, the push may go with it; if the member
 * silenced the category, neither happens.
 */
export function pushAllowed(
  prefs: NotificationPreferences | null | undefined,
  category: NotificationCategory
): boolean {
  return bellAllowed(prefs, category);
}

/** Trim to a hard budget on a word boundary where one is close enough. */
export function truncate(text: string, max: number): string {
  const s = (text || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * A stable collapse key for an item, so five edits to one milestone show the
 * member one notification rather than five.
 */
export function pushTag(collection?: string | null, item?: string | null): string | undefined {
  if (!collection || !item) return undefined;
  return `${collection}:${item}`;
}

/**
 * Build the payload the service worker receives. `path` is org-relative (e.g.
 * "/admin/projects"); it becomes `/{slug}{path}` so a tap lands in the right
 * community, and absolute when an origin is supplied (`safeRequestOrigin`).
 */
export function buildPushPayload(input: {
  title: string;
  body: string;
  org: PushOrgContext;
  /** Org-relative path. Defaults to the org root. */
  path?: string | null;
  origin?: string | null;
  collection?: string | null;
  item?: string | null;
  /** Authoritative unread total for the app icon. */
  badgeCount?: number;
  actions?: PushActionInput[] | null;
}): PushPayload {
  const path = input.path && input.path.startsWith("/") ? input.path : `/${input.path || ""}`;
  const rel = `/${input.org.slug}${path === "/" ? "" : path}`;
  const origin = (input.origin || "").replace(/\/$/, "");
  const payload: PushPayload = {
    title: truncate(input.title, PUSH_TITLE_MAX),
    body: truncate(input.body, PUSH_BODY_MAX),
    url: origin ? `${origin}${rel}` : rel,
    org: { id: input.org.id, slug: input.org.slug, name: input.org.name ?? null },
  };
  const tag = pushTag(input.collection, input.item);
  if (tag) payload.tag = tag;
  if (typeof input.badgeCount === "number" && Number.isFinite(input.badgeCount)) {
    payload.badgeCount = Math.max(0, Math.floor(input.badgeCount));
  }
  const actions = resolvePushActions(input.actions, input.org.slug, origin);
  if (actions.length) payload.actions = actions;
  return payload;
}

/**
 * Resolve the buttons' links the same way the body's is: org-scoped, absolute
 * once an origin is known. Drops anything malformed rather than shipping a
 * button that goes nowhere, and caps the count and title length.
 */
export function resolvePushActions(
  inputs: PushActionInput[] | null | undefined,
  slug: string,
  origin: string
): PushAction[] {
  const out: PushAction[] = [];
  const seen = new Set<string>();
  for (const a of inputs || []) {
    if (!a || !a.action || !a.title || !a.path || !a.path.startsWith("/")) continue;
    if (seen.has(a.action)) continue;
    seen.add(a.action);
    const rel = a.root ? a.path : `/${slug}${a.path === "/" ? "" : a.path}`;
    out.push({
      action: a.action,
      title: truncate(a.title, PUSH_ACTION_TITLE_MAX),
      url: origin ? `${origin}${rel}` : rel,
    });
    if (out.length >= PUSH_ACTIONS_MAX) break;
  }
  return out;
}

/**
 * The message that goes on the wire: the payload wrapped in Declarative Web Push
 * (WebKit, Safari 18.4+). `web_push: 8030` + `notification` lets Safari show the
 * notification itself even when the service worker has been evicted or fails —
 * on iOS the worker is the fragile half. `mutable: true` still hands it to
 * `sw.js` first where one runs, which shows its own notification (icon, badge
 * glyph, buttons, the badge count) in place of Safari's. Browsers without
 * declarative support only ever see a `push` event; the worker reads
 * `notification` and falls back to the top-level fields, which stay for a
 * worker still on an older version.
 *
 * `navigate` must be absolute, and HOA Connect has no single app origin (each
 * community has its own host), so the payload's own `url` decides: absolute
 * (the caller knew the origin) → declarative; relative → the legacy shape alone,
 * rather than a declarative message Safari would reject.
 *
 * The community's name leads the body here as it does in `sw.js`, so a
 * notification Safari shows on its own still says which building it is from.
 */
export type PushMessage = PushPayload & {
  web_push?: 8030;
  mutable?: true;
  notification?: { title: string; navigate: string; body?: string; tag?: string };
};

export function declarativePushMessage(payload: PushPayload): PushMessage {
  if (!/^https?:\/\//.test(payload.url || "")) return { ...payload };
  const orgName = payload.org?.name;
  const body = orgName ? (payload.body ? `${orgName} · ${payload.body}` : orgName) : payload.body;
  const notification: NonNullable<PushMessage["notification"]> = {
    title: payload.title || "HOA Connect",
    navigate: payload.url,
  };
  if (body) notification.body = body;
  if (payload.tag) notification.tag = payload.tag;
  return { web_push: 8030, mutable: true, notification, ...payload };
}
