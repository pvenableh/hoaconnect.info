/**
 * useConnections — the client side of /api/org/connections and
 * /api/org/security (docs/spec-connections.md, "Routes" and "Pages").
 *
 * Two audiences:
 *
 * - **Set up** (admins): the community's connections, the two connection
 *   add-ons, the providers that can be added, row actions and the audit.
 *   Credentials only ever travel up: nothing here reads one back, and the
 *   route never answers `secret` (only `secret_hint`, the last four).
 * - **See** (admins and the `security` area): door activity, people, doors,
 *   an entry's photo, and the cameras with their snapshots and live links. **Every one of these requests logs a view** before the
 *   route answers, so a page calls them only for what the person opened: no
 *   prefetching another tab, no polling.
 *
 * Thin by design: each function is one request and returns the route's
 * answer. `connectionErrorOf` turns a refusal into the sentence to show.
 */
import { failureReason } from "#core/shared/failure-reason";
import type { AccessDoor, AccessResult, Camera } from "#core/shared/connections/categories";
import type { LinkedAccessEvent, LinkedAccessPerson } from "#core/shared/connections/roster";
import type { ConnectionCategory, ConnectionProvider, ConnectionStatus, ConnectionViewKind } from "#core/shared/connections/records";

/** A connection as the admin routes answer it (CONNECTION_PUBLIC_FIELDS). */
export interface Connection {
  id: string;
  category: ConnectionCategory;
  provider: ConnectionProvider;
  label: string;
  status: ConnectionStatus;
  /** The last four characters of the saved token, or null. */
  secret_hint: string | null;
  settings: Record<string, unknown> | null;
  last_ok_at: string | null;
  last_error: string | null;
  date_created: string | null;
  date_updated: string | null;
}

export interface ConnectionProviderOption {
  provider: ConnectionProvider;
  label: string;
  categories: ConnectionCategory[];
  /** The credential inputs to ask for: password fields, never prefilled. */
  credentialFields: { key: string; label: string }[];
}

export interface ConnectionsSetup {
  connections: Connection[];
  /** Only the categories that have an add-on (bank_feed is gated by the finance level). */
  addons: Partial<Record<ConnectionCategory, boolean>>;
  providers: ConnectionProviderOption[];
}

export type ConnectionAddonKey = "connection_access" | "connection_cameras";

export interface ConnectionTestOutcome {
  ok: boolean;
  reason?: string;
  message?: string;
  connection: Connection;
}

export interface ConnectionAuditRow {
  id: string;
  at: string | null;
  kind: ConnectionViewKind | string;
  kindLabel: string;
  subject: string | null;
  user: { id: string; name: string } | null;
  connection: { id: string; label: string | null; provider: string | null } | null;
}

export interface ConnectionAuditFilters {
  user?: string | null;
  kind?: ConnectionViewKind | null;
  /** YYYY-MM-DD (UTC day). */
  from?: string | null;
  /** YYYY-MM-DD; the whole day is included. */
  to?: string | null;
}

export interface ConnectionAuditPage {
  views: ConnectionAuditRow[];
  total: number;
  page: number;
  limit: number;
}

/** The connection a Building access answer was read from. */
export interface AccessSource {
  id: string;
  label: string | null;
  provider: string | null;
}

export interface AccessEventsPage {
  connection: AccessSource;
  /** Each with the unit of the person who came in (docs/spec-connections.md, "Units and members"). */
  events: LinkedAccessEvent[];
  next: string | null;
}

export interface AccessPeoplePage {
  connection: AccessSource;
  /** Each with its unit, member (admins only) and flags. */
  people: LinkedAccessPerson[];
  next: string | null;
}

export interface AccessDoors {
  connection: AccessSource;
  doors: AccessDoor[];
}

export interface CameraList {
  connection: AccessSource;
  /** Whether the provider has a player to open (the demo has none). */
  live: boolean;
  cameras: Camera[];
}

export interface AccessEventFilters {
  cursor?: string | null;
  perPage?: number;
  door?: string | null;
  result?: AccessResult | null;
}

/**
 * What a refused request says. `hidden` is a plain 404 (no reason): the person
 * may not see this, and the page sends them away rather than explain.
 */
export interface ConnectionError {
  status: number | null;
  reason: string | null;
  message: string;
  addon: string | null;
  hidden: boolean;
}

export function connectionErrorOf(e: unknown, fallback: string): ConnectionError {
  const err = e as { statusCode?: number; status?: number; data?: { statusCode?: number; data?: { reason?: unknown; addon?: unknown } } } | null;
  const status = err?.statusCode ?? err?.status ?? err?.data?.statusCode ?? null;
  const body = err?.data;
  const reason = typeof body?.data?.reason === "string" ? body.data.reason : null;
  const said = failureReason(e, fallback);
  return {
    status,
    reason,
    // A bare "Not found" says nothing useful to a person.
    message: said === "Not found" ? fallback : said,
    addon: typeof body?.data?.addon === "string" ? body.data.addon : null,
    // module_off is a 404 too: the nav already hides the page with the module off.
    hidden: status === 404 && (reason === null || reason === "module_off"),
  };
}

/** The 503 / 409 / 403 an add-on toggle can answer, as one sentence. */
export function addonToggleErrorOf(e: unknown): string {
  const err = connectionErrorOf(e, "The add-on could not be changed.");
  if (err.status === 503) return "Billing for this add-on isn't set up on HOA Connect yet. Contact support to turn it on.";
  if (err.status === 409) return "Add-ons need a paid plan. Choose a plan in Billing first, then turn this on.";
  if (err.status === 403) return "Add-ons can't be changed in the demo community.";
  return err.message;
}

export const useConnections = () => {
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const route = useRoute();

  /** The URL's community wins over the stored selection (as useSpaces does). */
  const orgParam = (): Record<string, string> => {
    const slug = String(route.params?.slug ?? "").trim();
    if (slug) return { slug };
    return selectedOrgId.value ? { orgId: selectedOrgId.value } : {};
  };
  // No retry: ofetch repeats a GET once on 409 and 5xx, and every security
  // read is logged, so a refusal or provider failure would log a second view.
  const call = $fetch.create({ retry: 0 });
  const base = "/api/org/connections";
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
  const access = "/api/org/security/access";
  const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ""));

  // ── Set up (admins) ────────────────────────────────────────────────────────

  const setup = () => call<ConnectionsSetup>(base, { query: orgParam() });

  /** Turning one off pauses that category's connections (`paused` counts them). */
  const setAddon = (addon: ConnectionAddonKey, enabled: boolean) =>
    call<{ addon: ConnectionAddonKey; enabled: boolean; paused: number }>(`${base}/addon`, {
      method: "POST",
      body: { ...orgParam(), addon, enabled },
    });

  const create = (input: { provider: ConnectionProvider; category?: ConnectionCategory; label: string; credentials: Record<string, string> }) =>
    call<{ connection: Connection }>(base, { method: "POST", body: { ...orgParam(), ...input } });

  const update = (id: string, patch: { label?: string; credentials?: Record<string, string>; status?: "active" | "paused" }) =>
    call<{ connection: Connection }>(one(id), { method: "PATCH", body: { ...orgParam(), ...patch } });

  const remove = (id: string) => call<{ deleted: string }>(one(id), { method: "DELETE", query: orgParam() });

  /** 200 either way: the outcome goes beside the row. */
  const test = (id: string) => call<ConnectionTestOutcome>(`${one(id)}/test`, { method: "POST", body: orgParam() });

  const audit = (filters: ConnectionAuditFilters = {}, page = 1, limit = 50) =>
    call<ConnectionAuditPage>(`${base}/audit`, { query: { ...orgParam(), ...clean({ ...filters }), page, limit } });

  /** The same filters as a CSV download link (a plain GET; the session cookie goes with it). */
  const auditCsvUrl = (filters: ConnectionAuditFilters = {}) => {
    const qs = new URLSearchParams({ ...orgParam(), ...(clean({ ...filters }) as Record<string, string>), format: "csv" });
    return `${base}/audit?${qs.toString()}`;
  };

  // ── See (admins and the `security` area). Each call logs a view. ───────────

  const events = (filters: AccessEventFilters = {}) =>
    call<AccessEventsPage>(`${access}/events`, { query: { ...orgParam(), ...clean({ ...filters }) } });

  const people = (cursor: string | null = null) =>
    call<AccessPeoplePage>(`${access}/people`, { query: { ...orgParam(), ...clean({ cursor }) } });

  const doors = () => call<AccessDoors>(`${access}/doors`, { query: orgParam() });

  /**
   * An entry's photo as a Blob, as the Activity feed shows it beside the
   * entry (`feed=1`: covered by the feed page's own `event_list` row, so no
   * row per photo). Fetched rather than put in an <img src> so the session
   * and a refusal are handled here. The caller makes an object URL and
   * revokes it when the feed is left.
   */
  const eventPhoto = (id: string, near?: number | null) =>
    call<Blob>(`${access}/events/${encodeURIComponent(id)}/photo`, {
      query: { ...orgParam(), feed: 1, ...(near ? { near } : {}) },
      responseType: "blob",
    });

  const cams = "/api/org/security/cameras";
  const cam = (id: string) => `${cams}/${encodeURIComponent(id)}`;

  /** The community's cameras (logged as `camera_list`). */
  const cameras = () => call<CameraList>(cams, { query: orgParam() });

  /** A camera's latest image as a Blob (logged as `camera_snapshot`); as eventPhoto. */
  const cameraSnapshot = (id: string) => call<Blob>(`${cam(id)}/snapshot`, { query: orgParam(), responseType: "blob" });

  /** The vendor's player link (logged as `camera_live`). The page opens it in a new tab. */
  const cameraLive = (id: string) => call<{ url: string }>(`${cam(id)}/live`, { query: orgParam() });

  return { setup, setAddon, create, update, remove, test, audit, auditCsvUrl, events, people, doors, eventPhoto, cameras, cameraSnapshot, cameraLive };
};
