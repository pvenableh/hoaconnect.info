/**
 * The Verkada adapter (docs/spec-connections.md, "Adapters", Decided 1; Build
 * order 5): a community's Verkada cameras. Snapshots are Verkada's thumbnails;
 * live view is a link to Verkada's own player. No video passes through HOA
 * Connect.
 *
 * From Verkada's public API docs (read 2026-12-04, v2, which Verkada
 * recommends for new integrations; URLs in the step 5 note):
 *   - `POST /token` with the API key in `x-api-key` answers `{ token }`, valid
 *     for 30 minutes and not refreshable. Every other call sends the token in
 *     `x-verkada-auth`. The org is implied by the key: no org id anywhere.
 *   - `GET /v2/cameras?limit=&cursor=` answers `{ items: [{ camera_id, name,
 *     status, … }], cursor }`; more pages while `cursor` is present (limit at
 *     most 200).
 *   - `GET /v2/cameras/footage/thumbnails?camera_id=&resolution=low-res` is
 *     the thumbnail image (content type not documented).
 *   - `GET /v2/cameras/footage/link?camera_id=` with no timestamp answers
 *     `{ url }`, a live link into Command's player.
 *   - Keys are region-locked: api.verkada.com (US), api.oh.verkada.com,
 *     api.eu.verkada.com, api.au.verkada.com, api.verkadagov.com (GovCloud).
 *
 * The region: an admin types only the API key. The first token exchange tries
 * the regions in turn (the next only after a 401 or 403) and the one that
 * answers is remembered with the token. `settings.region` (one of
 * VERKADA_REGIONS' keys) skips the search. The key is only ever sent to
 * Verkada's own hosts.
 *
 * The token is cached in memory per key and region until two minutes before
 * its 30 minutes run out. A call answered 401 with a cached token exchanges a
 * fresh one once and tries again; a second 401 is the connection's (it is set
 * `failing` by withConnection).
 *
 * Rules every call keeps, as in swiftlane.ts: the `signal` goes to every fetch
 * (the 10 s timeout); redirects are refused, so neither the key nor the token
 * follows one; a non-2xx answer throws `ProviderHttpError(status)` with its
 * body dropped unread; an answer that is not what we expect throws
 * `provider_down`. Answers are read loosely: only `camera_id` and the sample
 * `status` "Live" are documented, so names and statuses fall back.
 */
import { createHash } from "node:crypto";
import type { Camera, CameraAdapter, ConnectionImage } from "#core/shared/connections/categories";
import { ProviderFailure, ProviderHttpError } from "./call";

/** Verkada's API hosts, in the order they are tried. */
export const VERKADA_REGIONS = Object.freeze({
  us: "https://api.verkada.com",
  eu: "https://api.eu.verkada.com",
  au: "https://api.au.verkada.com",
  oh: "https://api.oh.verkada.com",
  gov: "https://api.verkadagov.com",
} as const);
export type VerkadaRegion = keyof typeof VERKADA_REGIONS;

/** Tokens live 30 minutes; one is reused until this long before that. */
export const VERKADA_TOKEN_TTL_MS = 30 * 60_000;
export const VERKADA_TOKEN_MARGIN_MS = 2 * 60_000;
/** Cameras per page (Verkada's maximum) and pages read at most. */
export const VERKADA_PAGE_SIZE = 200;
export const VERKADA_MAX_PAGES = 10;
export const VERKADA_MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024;

export interface VerkadaOptions {
  readonly signal?: AbortSignal;
  /** Skip the region search (`settings.region`). */
  readonly region?: string | null;
  /** The fetch to use (tests stub it). */
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

// ── The token cache ─────────────────────────────────────────────────────────

interface CachedToken {
  readonly token: string;
  readonly region: VerkadaRegion;
  readonly expires: number;
}

/** Per API key (by fingerprint, never the key itself). In memory: dies with the server instance. */
const tokens = new Map<string, CachedToken>();
const MAX_TOKENS = 500;

function keyId(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("base64url").slice(0, 24);
}

/** Forget every cached token (tests). */
export function resetVerkadaTokens(): void {
  tokens.clear();
}

/** How many tokens are cached (tests). */
export function verkadaTokenCount(): number {
  return tokens.size;
}

export function verkadaRegionOf(v: unknown): VerkadaRegion | null {
  return typeof v === "string" && Object.hasOwn(VERKADA_REGIONS, v) ? (v as VerkadaRegion) : null;
}

// ── Reading loosely ─────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

function str(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

function pick(o: Obj, ...keys: string[]): unknown {
  for (const k of keys) {
    const v = o[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

const OFFLINE = /(offline|disconnect|unreachable|unplugged|not[\s_-]?live|down|error|inactive)/i;

/** Whether a camera's status reads as online. Only "Live" is documented; an unknown word counts as online. */
export function verkadaOnlineOf(status: unknown): boolean {
  if (typeof status === "boolean") return status;
  const s = str(status);
  if (!s) return true;
  return !OFFLINE.test(s);
}

/** One camera of `GET /v2/cameras`. Null without an id. */
export function verkadaCameraOf(o: unknown): Camera | null {
  if (!isObj(o)) return null;
  const id = str(pick(o, "camera_id", "id", "device_id"));
  if (!id) return null;
  const name = str(pick(o, "name", "camera_name")) ?? [str(o.site_name), str(o.model)].filter(Boolean).join(" ");
  return { id, name: name || `Camera ${id.slice(0, 8)}`, online: verkadaOnlineOf(pick(o, "status", "connection_status", "online")) };
}

/** A live link we may hand to the browser: https on Verkada's own hosts. */
export function verkadaPlayerUrlOf(raw: unknown): string | null {
  const s = str(raw);
  if (!s) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (host !== "verkada.com" && !host.endsWith(".verkada.com")) return null;
  return u.toString();
}

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
/** Camera ids are UUIDs; anything else is refused before a call. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

// ── The adapter ─────────────────────────────────────────────────────────────

export function verkadaAdapter(apiKey: string, options: VerkadaOptions = {}): CameraAdapter {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const signal = options.signal;
  const fixedRegion = verkadaRegionOf(options.region);
  const id = keyId(apiKey);

  async function drop(res: Response): Promise<void> {
    await res.body?.cancel().catch(() => undefined);
  }

  /** Exchange the key for a token in one region. Null after a 401 or 403 (the key is not that region's). */
  async function exchange(region: VerkadaRegion): Promise<string | null> {
    const res = await doFetch(`${VERKADA_REGIONS[region]}/token`, {
      method: "POST",
      headers: { "x-api-key": apiKey, accept: "application/json" },
      signal,
      redirect: "error",
    });
    if (res.status === 401 || res.status === 403) {
      await drop(res);
      return null;
    }
    if (!res.ok) {
      await drop(res);
      throw new ProviderHttpError(res.status);
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") throw e;
      throw new ProviderFailure("provider_down");
    }
    const token = isObj(body) ? str(body.token) : null;
    if (!token) throw new ProviderFailure("provider_down");
    return token;
  }

  /** A token: the cached one, or a fresh exchange (searching the regions unless one is set). */
  async function token(fresh = false): Promise<CachedToken> {
    const held = tokens.get(id);
    if (!fresh && held && held.expires > now() && (!fixedRegion || held.region === fixedRegion)) return held;
    tokens.delete(id);

    const order: VerkadaRegion[] = fixedRegion
      ? [fixedRegion]
      : held
        ? [held.region, ...(Object.keys(VERKADA_REGIONS) as VerkadaRegion[]).filter((r) => r !== held.region)]
        : (Object.keys(VERKADA_REGIONS) as VerkadaRegion[]);
    for (const region of order) {
      const t = await exchange(region);
      if (!t) continue;
      const entry: CachedToken = { token: t, region, expires: now() + VERKADA_TOKEN_TTL_MS - VERKADA_TOKEN_MARGIN_MS };
      tokens.set(id, entry);
      while (tokens.size > MAX_TOKENS) {
        const oldest = tokens.keys().next().value;
        if (oldest === undefined) break;
        tokens.delete(oldest);
      }
      return entry;
    }
    // No region took the key.
    throw new ProviderHttpError(401);
  }

  /**
   * A GET with the token. A 401 retries once with a fresh token; 404 is
   * returned when `allow404`. Any other non-2xx throws with the body dropped.
   */
  async function get(path: string, query: Record<string, string | number>, accept: string, allow404 = false): Promise<Response> {
    let t = await token();
    for (let attempt = 0; ; attempt++) {
      const url = new URL(path, VERKADA_REGIONS[t.region]);
      for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
      const res = await doFetch(url.toString(), { method: "GET", headers: { "x-verkada-auth": t.token, accept }, signal, redirect: "error" });
      if (res.ok || (allow404 && res.status === 404)) return res;
      await drop(res);
      if (res.status === 401 && attempt === 0) {
        t = await token(true);
        continue;
      }
      if (res.status === 401 || res.status === 403) tokens.delete(id);
      throw new ProviderHttpError(res.status);
    }
  }

  async function getJson(path: string, query: Record<string, string | number> = {}, allow404 = false): Promise<unknown | null> {
    const res = await get(path, query, "application/json", allow404);
    if (res.status === 404) {
      await drop(res);
      return null;
    }
    try {
      return await res.json();
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") throw e;
      throw new ProviderFailure("provider_down");
    }
  }

  return {
    provider: "verkada",
    category: "cameras",

    async test() {
      // The token exchange and one camera.
      await getJson("/v2/cameras", { limit: 1 });
      return { ok: true };
    },

    async listCameras(): Promise<readonly Camera[]> {
      const out: Camera[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < VERKADA_MAX_PAGES; page++) {
        const query: Record<string, string | number> = { limit: VERKADA_PAGE_SIZE };
        if (cursor) query.cursor = cursor;
        const body = await getJson("/v2/cameras", query);
        const items = isObj(body) ? (body.items ?? body.cameras ?? body.data) : Array.isArray(body) ? body : undefined;
        if (!Array.isArray(items)) throw new ProviderFailure("provider_down");
        for (const raw of items) {
          const cam = verkadaCameraOf(raw);
          if (cam) out.push(cam);
        }
        const next = isObj(body) ? str(body.cursor ?? body.next_page_token) : null;
        if (!next || next === cursor) break;
        cursor = next;
      }
      return out;
    },

    async snapshot(cameraId: string): Promise<ConnectionImage | null> {
      if (!SAFE_ID.test(cameraId)) return null;
      const res = await get("/v2/cameras/footage/thumbnails", { camera_id: cameraId, resolution: "low-res" }, "image/*", true);
      if (res.status === 404) {
        await drop(res);
        return null;
      }
      const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      const length = Number(res.headers.get("content-length"));
      if (!IMAGE_TYPES.has(type) || (Number.isFinite(length) && length > VERKADA_MAX_SNAPSHOT_BYTES)) {
        await drop(res);
        throw new ProviderFailure("provider_down");
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength === 0) return null;
      if (bytes.byteLength > VERKADA_MAX_SNAPSHOT_BYTES) throw new ProviderFailure("provider_down");
      return { bytes, contentType: type };
    },

    async liveUrl(cameraId: string): Promise<string | null> {
      if (!SAFE_ID.test(cameraId)) return null;
      // No timestamp: Verkada answers a live link.
      const body = await getJson("/v2/cameras/footage/link", { camera_id: cameraId }, true);
      if (body === null) return null;
      if (!isObj(body)) throw new ProviderFailure("provider_down");
      const url = verkadaPlayerUrlOf(body.url);
      if (!url) throw new ProviderFailure("provider_down");
      return url;
    },
  };
}
