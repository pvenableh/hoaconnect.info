/**
 * The Swiftlane adapter (docs/spec-connections.md, "Adapters"; Build order 3):
 * door activity, people and doors from a community's Swiftlane account.
 *
 * Base `https://admin.swiftlane.com/api/v1/`, the token in the `api-token`
 * header. The paths `event-feed/?page=&per_page=`, `users/` and `tenants/` are
 * the ones the 1033 project called. Swiftlane publishes no API reference
 * (searched 2026-12-04; see the step 3 note), so every answer shape here is
 * read defensively: a bare array or a `results` / `data` / `items` wrapper,
 * and each field under the names Swiftlane is likely to use. The step 6 live
 * check, with a token the operator enters in Setup › Connections, confirms the
 * real shapes and trims the guesses.
 *
 * Rules every call keeps:
 *   - the `signal` from withConnection goes to every fetch (the 10 s timeout);
 *   - a non-2xx answer throws `ProviderHttpError(status)` and its body is
 *     dropped unread, so nothing of Swiftlane's error text is kept or shown;
 *   - an answer that is not the JSON we expect throws `provider_down`.
 *
 * Event photos: the event is read again by id (`event-feed/<id>/`) and the
 * image is fetched from the URL it carries. That URL is provider data, so it
 * is fetched only over https from Swiftlane's own hosts or Google Cloud
 * Storage (Swiftlane runs on Google Cloud), and the token is sent only to
 * Swiftlane's hosts. Only image types, at most 5 MB.
 *
 * Sync (Decided 2) is not built: `sync` is absent.
 */
import type {
  AccessControlAdapter,
  AccessDoor,
  AccessEvent,
  AccessPerson,
  AccessResult,
  ConnectionImage,
  ConnectionPage,
  ListEventsInput,
  ListEventsResult,
} from "#core/shared/connections/categories";
import { ProviderFailure, ProviderHttpError } from "./call";

export const SWIFTLANE_BASE_URL = "https://admin.swiftlane.com/api/v1/";
export const SWIFTLANE_DEFAULT_PER_PAGE = 25;
export const SWIFTLANE_MAX_PER_PAGE = 100;
/** People are read in larger pages: a page of the People tab is one provider page. */
export const SWIFTLANE_PEOPLE_PER_PAGE = 50;
export const SWIFTLANE_MAX_PHOTO_BYTES = 5 * 1024 * 1024;
/** The doors endpoint is not documented: these are tried in turn, the next only after a 404. */
export const SWIFTLANE_DOOR_PATHS = ["access-points/", "doors/"] as const;

export interface SwiftlaneOptions {
  readonly signal?: AbortSignal;
  /** The fetch to use (tests stub it). */
  readonly fetch?: typeof fetch;
  readonly baseUrl?: string;
}

// ── Reading loosely ─────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** The first present value among `paths` (dotted for nested objects). */
function pick(o: Obj, ...paths: string[]): unknown {
  for (const path of paths) {
    let v: unknown = o;
    for (const part of path.split(".")) v = isObj(v) ? v[part] : undefined;
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

function str(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

/** The list in an answer: a bare array, or under results / data / items. */
function listOf(body: unknown): Obj[] {
  const raw = Array.isArray(body) ? body : isObj(body) ? (pick(body, "results", "data", "items", "events", "users") as unknown) : undefined;
  if (!Array.isArray(raw)) throw new ProviderFailure("provider_down");
  return raw.filter(isObj);
}

/** Whether a page envelope says there is more after `page`. */
function hasMore(body: unknown, page: number, perPage: number, got: number): boolean {
  if (isObj(body)) {
    if ("next" in body) return !!body.next;
    const total = Number(pick(body, "count", "total", "total_count", "meta.total"));
    if (Number.isFinite(total)) return page * perPage < total;
    const pages = Number(pick(body, "total_pages", "num_pages", "meta.total_pages"));
    if (Number.isFinite(pages)) return page < pages;
  }
  return got >= perPage;
}

function pageOf(cursor: string | null | undefined): number {
  const n = Number(cursor);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function perPageOf(perPage: number | undefined): number {
  if (!perPage || !Number.isFinite(perPage)) return SWIFTLANE_DEFAULT_PER_PAGE;
  return Math.min(SWIFTLANE_MAX_PER_PAGE, Math.max(1, Math.floor(perPage)));
}

function isoOf(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    // Seconds or milliseconds since the epoch.
    return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  }
  if (typeof v === "string" && v.trim()) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : new Date(t).toISOString();
  }
  return null;
}

const GRANTED = new Set(["granted", "success", "succeeded", "successful", "allowed", "unlocked", "accepted", "ok", "approved"]);
const DENIED = new Set(["denied", "failed", "failure", "rejected", "unauthorized", "not_allowed", "blocked", "invalid"]);

function resultOf(o: Obj): AccessResult {
  const b = pick(o, "access_granted", "is_success", "success", "granted");
  if (typeof b === "boolean") return b ? "granted" : "denied";
  const s = str(pick(o, "result", "status", "access_result", "event_status"))?.toLowerCase().replace(/[\s-]+/g, "_");
  if (s && GRANTED.has(s)) return "granted";
  if (s && DENIED.has(s)) return "denied";
  // An event type that names a failure ("face_denied", "unlock_failed").
  const t = str(pick(o, "event_type", "type"))?.toLowerCase() ?? "";
  return /(denied|fail|reject|unauthori[sz]ed|invalid)/.test(t) ? "denied" : "granted";
}

function nameOf(o: Obj): string | null {
  const full = str(pick(o, "name", "full_name", "display_name"));
  if (full) return full;
  const parts = [str(pick(o, "first_name", "firstname")), str(pick(o, "last_name", "lastname"))].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

function personOf(o: Obj): AccessEvent["person"] {
  const user = pick(o, "user", "person", "visitor");
  if (isObj(user)) {
    const id = str(pick(user, "id", "uuid", "user_id"));
    const name = nameOf(user);
    if (id || name) return { id: id ?? "", name: name ?? "Unknown" };
  }
  const id = str(pick(o, "user_id", "person_id"));
  const name = str(pick(o, "user_name", "user_full_name", "person_name", "name"));
  return id || name ? { id: id ?? "", name: name ?? "Unknown" } : null;
}

function photoUrlOf(o: Obj): string | null {
  return str(pick(o, "image_url", "photo_url", "face_image_url", "snapshot_url", "image", "photo", "face_image", "media.image_url"));
}

/** One event-feed entry. Null when it has no id or time (it cannot be shown or opened). */
export function swiftlaneEventOf(o: Obj): AccessEvent | null {
  const id = str(pick(o, "id", "event_id", "uuid"));
  const at = isoOf(pick(o, "timestamp", "created_at", "event_time", "time", "date_created", "created"));
  if (!id || !at) return null;
  const doorObj = pick(o, "access_point", "door", "entrance");
  const door =
    str(pick(o, "access_point_name", "door_name", "entrance_name")) ?? (isObj(doorObj) ? nameOf(doorObj) : str(doorObj)) ?? "Unknown door";
  const doorId = str(pick(o, "access_point_id", "door_id", "entrance_id")) ?? (isObj(doorObj) ? str(pick(doorObj, "id", "uuid")) : null);
  const method = str(pick(o, "access_method", "method", "unlock_method", "credential_type", "event_type", "type")) ?? "unknown";
  return {
    id,
    at,
    door,
    doorId,
    person: personOf(o),
    method: method.toLowerCase(),
    result: resultOf(o),
    hasPhoto: !!photoUrlOf(o) || pick(o, "has_image", "has_photo") === true,
  };
}

/** One user. Null without an id. */
export function swiftlanePersonOf(o: Obj, tenants: ReadonlyMap<string, string> = new Map()): AccessPerson | null {
  const id = str(pick(o, "id", "uuid", "user_id"));
  if (!id) return null;
  const tenant = pick(o, "tenant", "unit");
  const tenantId = str(pick(o, "tenant_id", "unit_id")) ?? (isObj(tenant) ? str(pick(tenant, "id", "uuid")) : null);
  const unit =
    str(pick(o, "unit_name", "tenant_name", "unit_number", "apartment")) ??
    (isObj(tenant) ? nameOf(tenant) ?? str(pick(tenant, "unit_number", "number")) : str(tenant)) ??
    (tenantId ? tenants.get(tenantId) ?? null : null);
  const activeFlag = pick(o, "is_active", "active", "enabled");
  const suspended = pick(o, "is_suspended", "suspended", "is_disabled");
  const status = str(pick(o, "status"))?.toLowerCase();
  const active =
    typeof activeFlag === "boolean" ? activeFlag : typeof suspended === "boolean" ? !suspended : status ? status === "active" : true;
  return { id, name: nameOf(o) ?? str(pick(o, "email")) ?? "Unknown", email: str(pick(o, "email")), unit: unit ?? null, active };
}

/** One door or access point. Null without an id. */
export function swiftlaneDoorOf(o: Obj): AccessDoor | null {
  const id = str(pick(o, "id", "uuid", "access_point_id"));
  if (!id) return null;
  return { id, name: nameOf(o) ?? str(pick(o, "access_point_name", "door_name", "label")) ?? `Door ${id}` };
}

// ── Photos ──────────────────────────────────────────────────────────────────

/** Whether a photo URL from an event may be fetched, and whether the token goes with it. */
export function swiftlanePhotoTarget(raw: string, base = SWIFTLANE_BASE_URL): { url: string; withToken: boolean } | null {
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  const host = u.hostname.toLowerCase();
  const swiftlane = host === "swiftlane.com" || host.endsWith(".swiftlane.com");
  const gcs = host === "storage.googleapis.com";
  if (!swiftlane && !gcs) return null;
  return { url: u.toString(), withToken: swiftlane };
}

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

// ── The adapter ─────────────────────────────────────────────────────────────

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function swiftlaneAdapter(token: string, options: SwiftlaneOptions = {}): AccessControlAdapter {
  const doFetch = options.fetch ?? fetch;
  const base = options.baseUrl ?? SWIFTLANE_BASE_URL;
  const signal = options.signal;

  /** A response, or ProviderHttpError with the body dropped. 404 is returned when `allow404`. */
  async function call(url: string, init: { withToken: boolean; accept: string }, allow404 = false): Promise<Response> {
    const headers: Record<string, string> = { accept: init.accept };
    if (init.withToken) headers["api-token"] = token;
    // No redirects: the token must not follow one, and a photo URL must not lead off the allowed hosts.
    const res = await doFetch(url, { method: "GET", headers, signal, redirect: "error" });
    if (res.ok || (allow404 && res.status === 404)) return res;
    await res.body?.cancel().catch(() => undefined);
    throw new ProviderHttpError(res.status);
  }

  async function getJson(path: string, query: Record<string, string | number> = {}, allow404 = false): Promise<unknown | null> {
    const url = new URL(path, base);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
    const res = await call(url.toString(), { withToken: true, accept: "application/json" }, allow404);
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    try {
      return await res.json();
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") throw e;
      throw new ProviderFailure("provider_down");
    }
  }

  async function tenantNames(): Promise<Map<string, string>> {
    const body = await getJson("tenants/", { page: 1, per_page: SWIFTLANE_MAX_PER_PAGE });
    const out = new Map<string, string>();
    for (const t of listOf(body)) {
      const id = str(pick(t, "id", "uuid"));
      const name = nameOf(t) ?? str(pick(t, "unit_number", "number"));
      if (id && name) out.set(id, name);
    }
    return out;
  }

  return {
    provider: "swiftlane",
    category: "access_control",

    async test() {
      // The cheapest authenticated read: one user.
      await getJson("users/", { page: 1, per_page: 1 });
      return { ok: true };
    },

    async listEvents(input: ListEventsInput = {}): Promise<ListEventsResult> {
      const page = pageOf(input.cursor);
      const perPage = perPageOf(input.perPage);
      const body = await getJson("event-feed/", { page, per_page: perPage });
      const rows = listOf(body);
      const since = input.since ? Date.parse(input.since) : Number.NaN;
      // Swiftlane documents no filters: the door, result and since filters are applied to the page here.
      const events = rows
        .map(swiftlaneEventOf)
        .filter((e): e is AccessEvent => !!e)
        .filter((e) => Number.isNaN(since) || Date.parse(e.at) >= since)
        .filter((e) => !input.door || e.doorId === input.door)
        .filter((e) => !input.result || e.result === input.result);
      return { events, next: hasMore(body, page, perPage, rows.length) ? String(page + 1) : null };
    },

    async eventPhoto(id: string): Promise<ConnectionImage | null> {
      if (!SAFE_ID.test(id)) return null;
      const body = await getJson(`event-feed/${id}/`, {}, true);
      if (body === null) return null;
      const event = isObj(body) && isObj(body.data) ? body.data : body;
      if (!isObj(event)) throw new ProviderFailure("provider_down");
      const raw = photoUrlOf(event);
      if (!raw) return null;
      const target = swiftlanePhotoTarget(raw, base);
      if (!target) throw new ProviderFailure("provider_down");
      const res = await call(target.url, { withToken: target.withToken, accept: "image/*" }, true);
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }
      const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      const length = Number(res.headers.get("content-length"));
      if (!PHOTO_TYPES.has(type) || (Number.isFinite(length) && length > SWIFTLANE_MAX_PHOTO_BYTES)) {
        await res.body?.cancel().catch(() => undefined);
        throw new ProviderFailure("provider_down");
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > SWIFTLANE_MAX_PHOTO_BYTES || bytes.byteLength === 0) throw new ProviderFailure("provider_down");
      return { bytes, contentType: type };
    },

    async listPeople(input: { cursor?: string | null } = {}): Promise<ConnectionPage<AccessPerson>> {
      const page = pageOf(input.cursor);
      const body = await getJson("users/", { page, per_page: SWIFTLANE_PEOPLE_PER_PAGE });
      const rows = listOf(body);
      // A user that names its tenant only by id needs the tenants list for the unit.
      const needsTenants = rows.some((r) => !pick(r, "unit_name", "tenant_name", "unit_number", "apartment") && !isObj(pick(r, "tenant", "unit")) && pick(r, "tenant_id", "unit_id"));
      const tenants = needsTenants ? await tenantNames() : new Map<string, string>();
      return {
        items: rows.map((r) => swiftlanePersonOf(r, tenants)).filter((p): p is AccessPerson => !!p),
        next: hasMore(body, page, SWIFTLANE_PEOPLE_PER_PAGE, rows.length) ? String(page + 1) : null,
      };
    },

    async listDoors(): Promise<readonly AccessDoor[]> {
      for (const path of SWIFTLANE_DOOR_PATHS) {
        const body = await getJson(path, { page: 1, per_page: SWIFTLANE_MAX_PER_PAGE }, true);
        if (body === null) continue;
        return listOf(body).map(swiftlaneDoorOf).filter((d): d is AccessDoor => !!d);
      }
      throw new ProviderHttpError(404);
    },
  };
}
