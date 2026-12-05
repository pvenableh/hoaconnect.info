/**
 * The Swiftlane adapter (docs/spec-connections.md, "Adapters"; Build order 3):
 * door activity, people and doors from a community's Swiftlane account.
 *
 * Base `https://admin.swiftlane.com/api/v1/`, the token in the `api-token`
 * header. Swiftlane publishes no API reference; the shapes here are the ones
 * the live read-only check found on 2026-12-05 (the spec's "Open: live
 * checks", Swiftlane list):
 *
 *   - Every list answers `{ data: { <name>: [...] }, metadata: { has_next,
 *     has_prev, total_count } }`: `events_feed` from `event-feed/`, `users`,
 *     `tenants`, `sites`. `page` and `per_page` work; `per_page` defaults to
 *     20 and is capped at 100 without an error.
 *   - Ids are 18–19-digit integers, past JavaScript's safe range, so only the
 *     `*_id_str` / `id_str` strings are read.
 *   - Event times are RFC 1123 in GMT ("Sat, 05 Dec 2026 12:28:10 GMT").
 *   - The event feed takes no filters that we found: door, result and since
 *     are applied to each page here.
 *   - There is no single-event endpoint (`event-feed/<id>/` answers 500). An
 *     event's photo is `photo_path` on the feed row: a signed S3 URL on
 *     `prod-sp-workspaces.s3.amazonaws.com` (`AWSAccessKeyId`, `Signature`,
 *     `Expires` one day out), no token, no redirect, served as
 *     `binary/octet-stream`. So the feed's photo URLs are remembered in memory
 *     per connection (see "Photos"), and a photo is found again by reading the
 *     feed again when it is not remembered, from where the page said it was
 *     listed (`near`).
 *   - Doors are the `access_points` inside each of `sites/` (`access-points/`
 *     wants a `user_id`).
 *   - Users carry no unit: each tenant lists its `users`, and its
 *     `display_name` starts with the unit ("12: Name").
 *   - No token answers 401; a wrong token 403. A path without its trailing
 *     slash answers 308 to `http://`, which `redirect: "error"` refuses, so
 *     every path keeps its slash.
 *
 * Rules every call keeps:
 *   - the `signal` from withConnection goes to every fetch (the 10 s timeout);
 *   - a non-2xx answer throws `ProviderHttpError(status)` and its body is
 *     dropped unread, so nothing of Swiftlane's error text is kept or shown;
 *   - an answer that is not the JSON we expect throws `provider_down`;
 *   - no redirects are followed.
 *
 * Sync (Decided 2) is not built: `sync` is absent.
 */
import { createHash } from "node:crypto";
import type {
  AccessControlAdapter,
  AccessDoor,
  AccessEvent,
  AccessPerson,
  AccessResult,
  ConnectionImage,
  ConnectionPage,
  EventPhotoHint,
  ListEventsInput,
  ListEventsResult,
} from "#core/shared/connections/categories";
import { ProviderFailure, ProviderHttpError } from "./call";

export const SWIFTLANE_BASE_URL = "https://admin.swiftlane.com/api/v1/";
export const SWIFTLANE_DEFAULT_PER_PAGE = 25;
/** Swiftlane's own cap: a larger `per_page` quietly answers 100. */
export const SWIFTLANE_MAX_PER_PAGE = 100;
/** People are read in larger pages: a page of the People tab is one provider page. */
export const SWIFTLANE_PEOPLE_PER_PAGE = 50;
/** Tenant pages read to name units (a building's tenants rarely pass one page). */
export const SWIFTLANE_MAX_TENANT_PAGES = 3;
/**
 * Feed pages of 100 read to find a photo that is not remembered: from the
 * page the hint points at (or the first), onward, since newer events push an
 * event to later pages after it was listed. Four pages are about 3 days at
 * 1033 Lenox; with a hint, any age is found while it stays near its place.
 */
export const SWIFTLANE_PHOTO_SEARCH_PAGES = 4;
export const SWIFTLANE_MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export interface SwiftlaneOptions {
  readonly signal?: AbortSignal;
  /** The fetch to use (tests stub it). */
  readonly fetch?: typeof fetch;
  readonly baseUrl?: string;
}

// ── Reading ─────────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** An id string: digits only ("None" and the unsafe numbers are not ids). */
function idOf(v: unknown): string | null {
  const s = str(v);
  return s && /^\d{1,30}$/.test(s) ? s : null;
}

/** The list at `data.<name>`, and whether `metadata.has_next`. */
function listOf(body: unknown, name: string): { rows: Obj[]; hasNext: boolean } {
  const data = isObj(body) ? body.data : undefined;
  const raw = isObj(data) ? data[name] : undefined;
  if (!Array.isArray(raw)) throw new ProviderFailure("provider_down");
  const meta = isObj(body) && isObj(body.metadata) ? body.metadata : {};
  return { rows: raw.filter(isObj), hasNext: meta.has_next === true };
}

function pageOf(cursor: string | null | undefined): number {
  const n = Number(cursor);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function perPageOf(perPage: number | undefined): number {
  if (!perPage || !Number.isFinite(perPage)) return SWIFTLANE_DEFAULT_PER_PAGE;
  return Math.min(SWIFTLANE_MAX_PER_PAGE, Math.max(1, Math.floor(perPage)));
}

/** "Sat, 05 Dec 2026 12:28:10 GMT" (or any date Date.parse reads) as ISO. */
function isoOf(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/**
 * `access_status` values seen: Granted, completed (a visitor let in), Denied,
 * Unrecognized Face, Incorrect Pin, and Motion Detected (a reader saw someone;
 * nobody tried to come in).
 */
const GRANTED = new Set(["granted", "completed"]);
const MOTION = new Set(["motion detected"]);

function resultOf(status: string): AccessResult {
  const s = status.toLowerCase();
  if (GRANTED.has(s)) return "granted";
  if (MOTION.has(s)) return "motion";
  return "denied";
}

/** `access_type` values seen, as the page's method keys. Others are lower-cased with underscores. */
const METHODS: Record<string, string> = {
  face_only: "face",
  pin_unlock: "pin",
  mobile_only: "mobile",
  remote_unlock: "remote",
  rex_unlock: "exit",
  visitor_access: "visitor",
  motion_detection: "motion",
};

function methodOf(type: string | null): string {
  if (!type) return "unknown";
  const key = type.toLowerCase().replace(/[\s-]+/g, "_");
  return METHODS[key] ?? key;
}

/** One event-feed row. Null when it has no id, time or status (it cannot be shown or opened). */
export function swiftlaneEventOf(o: Obj): AccessEvent | null {
  const id = idOf(o.id_str);
  const at = isoOf(o.created_at);
  const status = str(o.access_status);
  if (!id || !at || !status) return null;
  // `employee_name` is set without a user on an exit button ("REX 1"): a person only with a user id.
  const userId = idOf(o.user_id_str);
  return {
    id,
    at,
    door: str(o.access_point_name) ?? "Unknown door",
    doorId: idOf(o.access_point_id_str),
    person: userId ? { id: userId, name: str(o.employee_name) ?? "Unknown" } : null,
    method: methodOf(str(o.access_type)),
    result: resultOf(status),
    hasPhoto: !!str(o.photo_path),
  };
}

/** The unit a tenant names: the part of `display_name` before its colon ("12: Name" → "12"). */
export function swiftlaneUnitOf(tenant: Obj): string | null {
  const display = str(tenant.display_name);
  const m = display?.match(/^([^:]{1,20}):/);
  return m ? m[1]!.trim() || null : display ?? str(tenant.name);
}

/** One user. Null without an id. `units` maps user id → unit, from tenants/. */
export function swiftlanePersonOf(o: Obj, units: ReadonlyMap<string, string> = new Map()): AccessPerson | null {
  const id = idOf(o.id_str);
  if (!id) return null;
  const name = [str(o.first_name), str(o.last_name)].filter(Boolean).join(" ") || null;
  const email = str(o.email);
  // `status` values seen: active, Invite Sent, Deactivated.
  const active = (str(o.status) ?? "").toLowerCase() !== "deactivated";
  return { id, name: name ?? email ?? "Unknown", email, unit: units.get(id) ?? null, active };
}

/** One access point inside a site. Null without an id. */
export function swiftlaneDoorOf(o: Obj): AccessDoor | null {
  const id = idOf(o.id_str);
  if (!id) return null;
  return { id, name: str(o.short_name) ?? str(o.description) ?? `Door ${id.slice(-4)}` };
}

// ── Photos ──────────────────────────────────────────────────────────────────

/** The S3 bucket Swiftlane serves entry photos from (signed URLs, no token). */
const PHOTO_HOST = /^prod-sp-workspaces\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com$/;

/** Whether a photo URL from an event may be fetched. The token never goes with it. */
export function swiftlanePhotoTarget(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  if (!PHOTO_HOST.test(u.hostname.toLowerCase())) return null;
  return u.toString();
}

/** The image type from its first bytes: S3 answers `binary/octet-stream`. */
export function sniffImageType(b: Uint8Array): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}

const PHOTO_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "binary/octet-stream", "application/octet-stream"]);

/**
 * Photo URLs seen in the feed, per connection (a fingerprint of its token)
 * and event, until their signature expires. In memory only, like the list
 * cache: it dies with the server instance.
 */
const PHOTO_MEMORY_MAX = 5000;
const photoMemory = new Map<string, { url: string; expires: number }>();

function rememberPhoto(scope: string, id: string, url: string, now = Date.now()): void {
  let expires = now + 60 * 60_000;
  try {
    const e = Number(new URL(url).searchParams.get("Expires"));
    if (Number.isFinite(e) && e > 0) expires = e * 1000 - 60_000;
  } catch {
    return;
  }
  if (expires <= now) return;
  const key = `${scope}:${id}`;
  photoMemory.delete(key);
  photoMemory.set(key, { url, expires });
  while (photoMemory.size > PHOTO_MEMORY_MAX) photoMemory.delete(photoMemory.keys().next().value!);
}

function recalledPhoto(scope: string, id: string, now = Date.now()): string | null {
  const key = `${scope}:${id}`;
  const hit = photoMemory.get(key);
  if (!hit) return null;
  if (hit.expires <= now) {
    photoMemory.delete(key);
    return null;
  }
  return hit.url;
}

/** Tests: forget every remembered photo URL. */
export function clearSwiftlanePhotoMemory(): void {
  photoMemory.clear();
}

// ── The adapter ─────────────────────────────────────────────────────────────

export function swiftlaneAdapter(token: string, options: SwiftlaneOptions = {}): AccessControlAdapter {
  const doFetch = options.fetch ?? fetch;
  const base = options.baseUrl ?? SWIFTLANE_BASE_URL;
  const signal = options.signal;
  const scope = createHash("sha256").update(`swiftlane:${token}`).digest("hex").slice(0, 16);

  /** A response, or ProviderHttpError with the body dropped. 404 is returned when `allow404`. */
  async function call(url: string, init: { withToken: boolean; accept: string }, allow404 = false): Promise<Response> {
    const headers: Record<string, string> = { accept: init.accept };
    if (init.withToken) headers["api-token"] = token;
    // No redirects: the token must not follow one, and a photo URL must not lead off the allowed host.
    const res = await doFetch(url, { method: "GET", headers, signal, redirect: "error" });
    if (res.ok || (allow404 && res.status === 404)) return res;
    await res.body?.cancel().catch(() => undefined);
    throw new ProviderHttpError(res.status);
  }

  async function getJson(path: string, query: Record<string, string | number> = {}): Promise<unknown> {
    const url = new URL(path, base);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
    const res = await call(url.toString(), { withToken: true, accept: "application/json" });
    try {
      return await res.json();
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") throw e;
      throw new ProviderFailure("provider_down");
    }
  }

  /** One feed page; every photo URL on it is remembered. */
  async function feedPage(page: number, perPage: number): Promise<{ rows: Obj[]; hasNext: boolean }> {
    const out = listOf(await getJson("event-feed/", { page, per_page: perPage }), "events_feed");
    for (const r of out.rows) {
      const id = idOf(r.id_str);
      const url = str(r.photo_path);
      if (id && url && swiftlanePhotoTarget(url)) rememberPhoto(scope, id, url);
    }
    return out;
  }

  /** user id → unit, from the tenants' own user lists. */
  async function unitsByUser(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (let page = 1; page <= SWIFTLANE_MAX_TENANT_PAGES; page++) {
      const { rows, hasNext } = listOf(await getJson("tenants/", { page, per_page: SWIFTLANE_MAX_PER_PAGE }), "tenants");
      for (const t of rows) {
        const unit = swiftlaneUnitOf(t);
        if (!unit || !Array.isArray(t.users)) continue;
        for (const u of t.users) {
          const id = isObj(u) ? idOf(u.id_str) : null;
          if (id && !out.has(id)) out.set(id, unit);
        }
      }
      if (!hasNext) break;
    }
    return out;
  }

  return {
    provider: "swiftlane",
    category: "access_control",

    async test() {
      // The cheapest authenticated read: one user.
      listOf(await getJson("users/", { page: 1, per_page: 1 }), "users");
      return { ok: true };
    },

    async listEvents(input: ListEventsInput = {}): Promise<ListEventsResult> {
      const page = pageOf(input.cursor);
      const perPage = perPageOf(input.perPage);
      const { rows, hasNext } = await feedPage(page, perPage);
      const since = input.since ? Date.parse(input.since) : Number.NaN;
      // The feed takes no filters: door, result and since are applied to the page here.
      const events = rows
        .map(swiftlaneEventOf)
        .filter((e): e is AccessEvent => !!e)
        .filter((e) => Number.isNaN(since) || Date.parse(e.at) >= since)
        .filter((e) => !input.door || e.doorId === input.door)
        .filter((e) => !input.result || e.result === input.result);
      return { events, next: hasNext ? String(page + 1) : null };
    },

    async eventPhoto(id: string, hint: EventPhotoHint = {}): Promise<ConnectionImage | null> {
      if (!idOf(id)) return null;
      // No single-event endpoint: the URL the feed gave, else the feed again, from where it was listed.
      let raw = recalledPhoto(scope, id);
      const near = hint.near && Number.isInteger(hint.near) && hint.near > 0 ? hint.near : 0;
      const first = Math.floor(near / SWIFTLANE_MAX_PER_PAGE) + 1;
      for (let page = first; !raw && page < first + SWIFTLANE_PHOTO_SEARCH_PAGES; page++) {
        const { rows, hasNext } = await feedPage(page, SWIFTLANE_MAX_PER_PAGE);
        const row = rows.find((r) => idOf(r.id_str) === id);
        if (row) {
          raw = str(row.photo_path);
          if (!raw) return null;
          break;
        }
        if (!hasNext) break;
      }
      if (!raw) return null;
      const url = swiftlanePhotoTarget(raw);
      if (!url) throw new ProviderFailure("provider_down");
      const res = await call(url, { withToken: false, accept: "image/*" }, true);
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }
      const declared = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      const length = Number(res.headers.get("content-length"));
      if (!PHOTO_CONTENT_TYPES.has(declared) || (Number.isFinite(length) && length > SWIFTLANE_MAX_PHOTO_BYTES)) {
        await res.body?.cancel().catch(() => undefined);
        throw new ProviderFailure("provider_down");
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > SWIFTLANE_MAX_PHOTO_BYTES || bytes.byteLength === 0) throw new ProviderFailure("provider_down");
      const type = sniffImageType(bytes);
      if (!type) throw new ProviderFailure("provider_down");
      return { bytes, contentType: type };
    },

    async listPeople(input: { cursor?: string | null } = {}): Promise<ConnectionPage<AccessPerson>> {
      const page = pageOf(input.cursor);
      const { rows, hasNext } = listOf(await getJson("users/", { page, per_page: SWIFTLANE_PEOPLE_PER_PAGE }), "users");
      // Users carry no unit: the tenants list each one's users.
      const units = rows.length ? await unitsByUser() : new Map<string, string>();
      return {
        items: rows.map((r) => swiftlanePersonOf(r, units)).filter((p): p is AccessPerson => !!p),
        next: hasNext ? String(page + 1) : null,
      };
    },

    async listDoors(): Promise<readonly AccessDoor[]> {
      const { rows } = listOf(await getJson("sites/", { page: 1, per_page: SWIFTLANE_MAX_PER_PAGE }), "sites");
      const doors: AccessDoor[] = [];
      for (const site of rows) {
        if (!Array.isArray(site.access_points)) continue;
        for (const ap of site.access_points) {
          const d = isObj(ap) ? swiftlaneDoorOf(ap) : null;
          if (d && !doors.some((x) => x.id === d.id)) doors.push(d);
        }
      }
      return doors;
    },

    async personUnits(): Promise<Readonly<Record<string, string>>> {
      return Object.fromEntries(await unitsByUser());
    },
  };
}
