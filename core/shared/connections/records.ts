/**
 * Connections (docs/spec-connections.md, "The records"): the values, limits
 * and retention the schema script, the routes, the adapters and the cron
 * share.
 *
 * A connection links one community to one outside system it already pays for:
 * a door-access system or a camera system. HOA Connect stores the credentials
 * (sealed, core/server/utils/connection-secrets.ts) and a log of who looked
 * (hoa_connection_views), never the data.
 *
 * Pure: no Directus, no H3, no clock (callers pass `now`).
 */

// ── Categories and providers ────────────────────────────────────────────────

/**
 * What a page reads a connection as. One monthly add-on each for access_control
 * and cameras (Decided 5); `bank_feed` has none, the Track finance level gates
 * it (docs/spec-bank-accounts.md, Decided 1); `accounting` has none until it
 * is priced (docs/spec-quickbooks.md, Q11).
 */
export const CONNECTION_CATEGORIES = ["access_control", "cameras", "bank_feed", "accounting"] as const;
export type ConnectionCategory = (typeof CONNECTION_CATEGORIES)[number];

/**
 *   swiftlane  door access (https://admin.swiftlane.com/api/v1/), step 3
 *   verkada    cameras (Decided 1), step 5
 *   plaid      bank feeds (docs/spec-bank-accounts.md), bank_feed only
 *   stripe_fc  bank feeds through Stripe Financial Connections
 *              (docs/spec-bank-feed-stripe.md), bank_feed only
 *   quickbooks QuickBooks Online (docs/spec-quickbooks.md), accounting only;
 *              its credentials come only from Intuit's sign-in
 *   demo       fixed sample data, no network (core/server/connections/demo.ts);
 *              it serves every category
 */
export const CONNECTION_PROVIDERS = ["swiftlane", "verkada", "plaid", "stripe_fc", "quickbooks", "demo"] as const;
export type ConnectionProvider = (typeof CONNECTION_PROVIDERS)[number];

/** The categories each provider serves. */
export const PROVIDER_CATEGORIES: Readonly<Record<ConnectionProvider, readonly ConnectionCategory[]>> = Object.freeze({
  swiftlane: Object.freeze(["access_control"] as const),
  verkada: Object.freeze(["cameras"] as const),
  plaid: Object.freeze(["bank_feed"] as const),
  stripe_fc: Object.freeze(["bank_feed"] as const),
  quickbooks: Object.freeze(["accounting"] as const),
  demo: Object.freeze(["access_control", "cameras", "bank_feed", "accounting"] as const),
});

/** Human names, for Setup › Connections. */
export const PROVIDER_LABELS: Readonly<Record<ConnectionProvider, string>> = Object.freeze({
  swiftlane: "Swiftlane",
  verkada: "Verkada",
  plaid: "Plaid (bank feed)",
  stripe_fc: "Stripe (bank feed)",
  quickbooks: "QuickBooks Online",
  demo: "Demo (sample data)",
});

export const CATEGORY_LABELS: Readonly<Record<ConnectionCategory, string>> = Object.freeze({
  access_control: "Building access",
  cameras: "Cameras",
  bank_feed: "Bank feed",
  accounting: "Accounting",
});

/** True when `provider` can serve `category`. */
export function providerServes(provider: unknown, category: unknown): boolean {
  const p = connectionProviderOf(provider);
  const c = connectionCategoryOf(category);
  return !!p && !!c && PROVIDER_CATEGORIES[p].includes(c);
}

// ── Status ──────────────────────────────────────────────────────────────────

/**
 *   active   read on request
 *   paused   by an admin, or because the category's add-on was turned off
 *            (credentials kept PAUSED_SECRET_RETENTION_DAYS, then deleted)
 *   failing  a read or test failed for an auth reason; an admin fixes the
 *            credentials
 */
export const CONNECTION_STATUSES = ["active", "paused", "failing"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];
export const DEFAULT_CONNECTION_STATUS: ConnectionStatus = "active";

// ── View kinds (the audit) ──────────────────────────────────────────────────

/** What a logged view opened. One row per request that returns data. */
export const CONNECTION_VIEW_KINDS = [
  "event_list",
  "event_photo",
  "people_list",
  "door_list",
  "camera_list",
  "camera_snapshot",
  "camera_live",
] as const;
export type ConnectionViewKind = (typeof CONNECTION_VIEW_KINDS)[number];

/** The category a view kind belongs to (for the add-on check and the audit filter). */
export const VIEW_KIND_CATEGORY: Readonly<Record<ConnectionViewKind, ConnectionCategory>> = Object.freeze({
  event_list: "access_control",
  event_photo: "access_control",
  people_list: "access_control",
  door_list: "access_control",
  camera_list: "cameras",
  camera_snapshot: "cameras",
  camera_live: "cameras",
});

export const VIEW_KIND_LABELS: Readonly<Record<ConnectionViewKind, string>> = Object.freeze({
  event_list: "Door activity",
  event_photo: "Entry photo",
  people_list: "People",
  door_list: "Doors",
  camera_list: "Cameras",
  camera_snapshot: "Camera snapshot",
  camera_live: "Live view",
});

// ── Field limits (route-checked; the columns only hold them) ────────────────

export const MAX_CONNECTION_LABEL_LENGTH = 80;
/** Last four characters of the token are shown; the column holds up to 12. */
export const MAX_SECRET_HINT_LENGTH = 12;
export const SECRET_HINT_CHARS = 4;
export const MAX_LAST_ERROR_LENGTH = 300;
export const MAX_VIEW_SUBJECT_LENGTH = 120;
/** Bank feed columns (docs/spec-bank-accounts.md §2). */
export const MAX_CONNECTION_EXTERNAL_ID_LENGTH = 80;
export const MAX_CONNECTION_INSTITUTION_LENGTH = 120;
/** The non-secret settings JSON, in UTF-8 bytes. */
export const MAX_CONNECTION_SETTINGS_BYTES = 8 * 1024;

// ── Retention ───────────────────────────────────────────────────────────────

/** The view log is kept two years (Decided 4), then the nightly cron removes it. */
export const VIEW_RETENTION_DAYS = 730;
/** A paused connection's credentials are kept 90 days, then deleted by the cron. */
export const PAUSED_SECRET_RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The cut-off: view rows created before it are removed. */
export function viewRetentionCutoff(now: Date): Date {
  return new Date(now.getTime() - VIEW_RETENTION_DAYS * DAY_MS);
}

/** The cut-off: a connection paused (date_updated) before it loses its credentials. */
export function pausedSecretCutoff(now: Date): Date {
  return new Date(now.getTime() - PAUSED_SECRET_RETENTION_DAYS * DAY_MS);
}

// ── Readers (unknown → value or null) ───────────────────────────────────────

function member<T extends string>(values: readonly T[], value: unknown): T | null {
  return typeof value === "string" && (values as readonly string[]).includes(value) ? (value as T) : null;
}

export const connectionCategoryOf = (v: unknown) => member(CONNECTION_CATEGORIES, v);
export const connectionProviderOf = (v: unknown) => member(CONNECTION_PROVIDERS, v);
export const connectionStatusOf = (v: unknown) => member(CONNECTION_STATUSES, v);
export const connectionViewKindOf = (v: unknown) => member(CONNECTION_VIEW_KINDS, v);

// ── Field rules ─────────────────────────────────────────────────────────────

/** The hint saved beside a sealed token: its last four characters, or null for a short one. */
export function secretHintOf(token: string): string | null {
  const t = token.trim();
  // A token of 8 characters or fewer would give away half of itself.
  if (t.length <= SECRET_HINT_CHARS * 2) return null;
  return t.slice(-SECRET_HINT_CHARS);
}

export type LabelCheck = { ok: true; value: string } | { ok: false; reason: "label_required" | "label_too_long" };

export function checkConnectionLabel(value: unknown): LabelCheck {
  const v = typeof value === "string" ? value.trim() : "";
  if (!v) return { ok: false, reason: "label_required" };
  if (v.length > MAX_CONNECTION_LABEL_LENGTH) return { ok: false, reason: "label_too_long" };
  return { ok: true, value: v };
}

/** A view's subject (the provider's event or camera id), cut to the column. */
export function viewSubjectOf(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const v = String(value).trim();
  return v ? v.slice(0, MAX_VIEW_SUBJECT_LENGTH) : null;
}

/** A provider error, cut to the column. Never the provider's response body. */
export function lastErrorOf(message: string): string {
  return message.trim().slice(0, MAX_LAST_ERROR_LENGTH);
}

// ── Row shapes ──────────────────────────────────────────────────────────────

/** A connection as the pure rules and the admin list read it. `secret` is never here. */
export interface ConnectionRow {
  readonly id?: string | null;
  readonly organization?: string | { id?: string | null } | null;
  readonly category?: string | null;
  readonly provider?: string | null;
  readonly label?: string | null;
  readonly status?: string | null;
  readonly secret_hint?: string | null;
  readonly settings?: Record<string, unknown> | null;
  readonly last_ok_at?: string | null;
  readonly last_error?: string | null;
}

/**
 * The fields a route that answers a browser may read from hoa_connections.
 * `secret` and `key_version` are not among them: only the adapter call path
 * reads the sealed value.
 */
export const CONNECTION_PUBLIC_FIELDS = [
  "id",
  "category",
  "provider",
  "label",
  "status",
  "secret_hint",
  "settings",
  "last_ok_at",
  "last_error",
  "date_created",
  "date_updated",
] as const;
