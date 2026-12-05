/**
 * The Verkada adapter (docs/spec-connections.md, "Adapters", Decided 1; Build
 * order 5), against stubbed fetch and the hand-written fixtures in
 * tests/fixtures/verkada/ (from Verkada's documented samples).
 *
 * Covered: the token exchange (`x-api-key` to `POST /token`), the token sent
 * as `x-verkada-auth`, reused until shortly before it expires, exchanged again
 * after a 401; the region search; the signal and `redirect: "error"` on every
 * fetch; cameras over two pages; snapshots (image types only); the live link
 * (Verkada hosts only); non-2xx → ProviderHttpError with the body unread; a
 * bad answer → provider_down; and through withConnection, a timeout and a 401
 * that sets the connection `failing`.
 */
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  VERKADA_REGIONS,
  VERKADA_TOKEN_MARGIN_MS,
  VERKADA_TOKEN_TTL_MS,
  resetVerkadaTokens,
  verkadaAdapter,
  verkadaCameraOf,
  verkadaOnlineOf,
  verkadaPlayerUrlOf,
  verkadaTokenCount,
} from "#core/server/connections/verkada";
import { ProviderFailure, ProviderHttpError } from "#core/server/connections/call";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

const FIX = join(__dirname, "..", "fixtures", "verkada");
const fixture = (name: string) => JSON.parse(readFileSync(join(FIX, name), "utf8"));
const API_KEY = "test-verkada-key-not-real-0000";
const TOKEN = fixture("token.json").token as string;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const CAM = "3f2b8c1e-6a4d-4e9b-9c7a-1d2e3f4a5b6c";

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  signal: AbortSignal | undefined;
  redirect: string | undefined;
}

type Route = (url: URL, call: Call) => Response | Promise<Response> | undefined;

function stubFetch(route: Route) {
  const calls: Call[] = [];
  const cancelled: string[] = [];
  const fn = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const call: Call = {
      method: init.method ?? "GET",
      url: url.toString(),
      headers: { ...(init.headers as Record<string, string>) },
      signal: init.signal ?? undefined,
      redirect: init.redirect,
    };
    calls.push(call);
    const res = (await route(url, call)) ?? new Response("not here", { status: 404 });
    const body = res.body;
    if (body) {
      const orig = body.cancel.bind(body);
      body.cancel = (r?: unknown) => {
        cancelled.push(url.toString());
        return orig(r);
      };
    }
    return res;
  }) as typeof fetch;
  return { fn, calls, cancelled };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const jpeg = () => new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(JPEG.byteLength) } });

/** Verkada at `origin` (US by default), answering the fixtures. */
function verkada(opts: { origin?: string; extra?: Route } = {}): Route {
  const origin = opts.origin ?? VERKADA_REGIONS.us;
  return (url, call) => {
    const own = opts.extra?.(url, call);
    if (own) return own;
    if (url.origin !== origin) {
      if (url.pathname === "/token") return json(fixture("error-401.json"), 401);
      return undefined;
    }
    if (url.pathname === "/token") {
      if (call.method !== "POST" || call.headers["x-api-key"] !== API_KEY) return json(fixture("error-401.json"), 401);
      return json({ token: TOKEN });
    }
    if (call.headers["x-verkada-auth"] !== TOKEN) return json(fixture("error-401.json"), 401);
    if (url.pathname === "/v2/cameras") {
      return json(fixture(url.searchParams.get("cursor") ? "cameras.page2.json" : "cameras.page1.json"));
    }
    if (url.pathname === "/v2/cameras/footage/thumbnails") return jpeg();
    if (url.pathname === "/v2/cameras/footage/link") return json(fixture("footage-link.json"));
    return undefined;
  };
}

beforeEach(() => resetVerkadaTokens());

// ── Readers ─────────────────────────────────────────────────────────────────

describe("readers", () => {
  it("a documented camera reads as id, name and online", () => {
    const [cam] = fixture("cameras.page1.json").items;
    expect(verkadaCameraOf(cam)).toEqual({ id: CAM, name: "Lobby Entrance", online: true });
  });

  it("no camera_id → null; no name → the site and model, then a short id", () => {
    expect(verkadaCameraOf({ name: "x" })).toBeNull();
    expect(verkadaCameraOf("nope")).toBeNull();
    expect(verkadaCameraOf({ camera_id: "abc", site_name: "Home", model: "CD52" })!.name).toBe("Home CD52");
    expect(verkadaCameraOf({ camera_id: "abcdef123456" })!.name).toBe("Camera abcdef12");
  });

  it("status: Live and unknown words are online; offline-ish words are not", () => {
    expect(verkadaOnlineOf("Live")).toBe(true);
    expect(verkadaOnlineOf("Streaming")).toBe(true);
    expect(verkadaOnlineOf(undefined)).toBe(true);
    expect(verkadaOnlineOf("Offline")).toBe(false);
    expect(verkadaOnlineOf("Not Live")).toBe(false);
    expect(verkadaOnlineOf("disconnected")).toBe(false);
    expect(verkadaOnlineOf(false)).toBe(false);
  });

  it("player links: https on Verkada's hosts only", () => {
    expect(verkadaPlayerUrlOf(fixture("footage-link.json").url)).toMatch(/^https:\/\/command\.verkada\.com\/cameras\//);
    expect(verkadaPlayerUrlOf("http://command.verkada.com/x")).toBeNull();
    expect(verkadaPlayerUrlOf("https://command.verkada.com.evil.example/x")).toBeNull();
    expect(verkadaPlayerUrlOf("https://user:pw@command.verkada.com/x")).toBeNull();
    expect(verkadaPlayerUrlOf("javascript:alert(1)")).toBeNull();
    expect(verkadaPlayerUrlOf(null)).toBeNull();
  });
});

// ── The token ───────────────────────────────────────────────────────────────

describe("the token", () => {
  it("is exchanged with x-api-key on POST /token, then sent as x-verkada-auth", async () => {
    const f = stubFetch(verkada());
    await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras();
    expect(f.calls[0]).toMatchObject({ method: "POST", url: `${VERKADA_REGIONS.us}/token`, redirect: "error" });
    expect(f.calls[0]!.headers["x-api-key"]).toBe(API_KEY);
    const reads = f.calls.slice(1);
    expect(reads.length).toBe(2);
    for (const c of reads) {
      expect(c.headers["x-verkada-auth"]).toBe(TOKEN);
      expect(c.headers["x-api-key"]).toBeUndefined();
      expect(c.redirect).toBe("error");
    }
  });

  it("is reused across adapters until two minutes before its 30 minutes run out", async () => {
    let t = 1_000_000;
    const now = () => t;
    const f = stubFetch(verkada());
    await verkadaAdapter(API_KEY, { fetch: f.fn, now }).liveUrl(CAM);
    await verkadaAdapter(API_KEY, { fetch: f.fn, now }).liveUrl(CAM);
    expect(f.calls.filter((c) => c.url.endsWith("/token"))).toHaveLength(1);
    expect(verkadaTokenCount()).toBe(1);

    t += VERKADA_TOKEN_TTL_MS - VERKADA_TOKEN_MARGIN_MS - 1;
    await verkadaAdapter(API_KEY, { fetch: f.fn, now }).liveUrl(CAM);
    expect(f.calls.filter((c) => c.url.endsWith("/token"))).toHaveLength(1);

    t += 2;
    await verkadaAdapter(API_KEY, { fetch: f.fn, now }).liveUrl(CAM);
    expect(f.calls.filter((c) => c.url.endsWith("/token"))).toHaveLength(2);
  });

  it("is never shared between keys", async () => {
    const f = stubFetch((url, call) => (url.pathname === "/token" ? json({ token: `tok-${call.headers["x-api-key"]}` }) : json(fixture("footage-link.json"))));
    await verkadaAdapter("key-one-000000", { fetch: f.fn }).liveUrl(CAM);
    await verkadaAdapter("key-two-000000", { fetch: f.fn }).liveUrl(CAM);
    expect(f.calls.filter((c) => c.url.endsWith("/token"))).toHaveLength(2);
    expect(f.calls[3]!.headers["x-verkada-auth"]).toBe("tok-key-two-000000");
  });

  it("a 401 on a cached token exchanges a fresh one once and tries again", async () => {
    let n = 0;
    let current = "";
    const f = stubFetch((url, call) => {
      if (url.pathname === "/token") {
        current = `tok-${++n}`;
        return json({ token: current });
      }
      return call.headers["x-verkada-auth"] === current ? json(fixture("footage-link.json")) : json(fixture("error-401.json"), 401);
    });
    await verkadaAdapter(API_KEY, { fetch: f.fn }).liveUrl(CAM);
    // Verkada forgets the token early.
    current = "revoked";
    const url = await verkadaAdapter(API_KEY, { fetch: f.fn }).liveUrl(CAM);
    expect(url).toMatch(/^https:\/\/command\.verkada\.com\//);
    expect(n).toBe(2);
    expect(f.cancelled.some((u) => u.includes("/footage/link"))).toBe(true);
  });

  it("a second 401 throws ProviderHttpError(401) and forgets the token", async () => {
    const f = stubFetch((url) => (url.pathname === "/token" ? json({ token: "t" }) : json(fixture("error-401.json"), 401)));
    const e = await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras().catch((x) => x);
    expect(e).toBeInstanceOf(ProviderHttpError);
    expect(e.status).toBe(401);
    expect(e.message).not.toContain("Invalid or expired");
    expect(verkadaTokenCount()).toBe(0);
  });

  it("a 403 (the key lacks camera read) throws ProviderHttpError(403) without a retry", async () => {
    const f = stubFetch((url) => (url.pathname === "/token" ? json({ token: "t" }) : json({ error_code: "forbidden" }, 403)));
    const e = await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras().catch((x) => x);
    expect(e).toMatchObject({ status: 403 });
    expect(f.calls.filter((c) => c.url.endsWith("/token"))).toHaveLength(1);
  });

  it("a token answer without a token is provider_down", async () => {
    const f = stubFetch((url) => (url.pathname === "/token" ? json({ nope: 1 }) : undefined));
    const e = await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras().catch((x) => x);
    expect(e).toBeInstanceOf(ProviderFailure);
    expect(e.reason).toBe("provider_down");
  });

  it("a 5xx on the exchange is the provider's, with the body dropped", async () => {
    const f = stubFetch(() => new Response("boom secret detail", { status: 503 }));
    const e = await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras().catch((x) => x);
    expect(e).toMatchObject({ status: 503 });
    expect(f.cancelled).toHaveLength(1);
    expect(f.calls).toHaveLength(1);
  });
});

// ── Regions ─────────────────────────────────────────────────────────────────

describe("regions", () => {
  it("searches the regions in turn and remembers the one that took the key", async () => {
    const f = stubFetch(verkada({ origin: VERKADA_REGIONS.eu }));
    const cams = await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras();
    expect(cams).toHaveLength(3);
    const exchanges = f.calls.filter((c) => c.url.endsWith("/token")).map((c) => new URL(c.url).origin);
    expect(exchanges).toEqual([VERKADA_REGIONS.us, VERKADA_REGIONS.eu]);
    for (const c of f.calls.filter((c) => !c.url.endsWith("/token"))) expect(new URL(c.url).origin).toBe(VERKADA_REGIONS.eu);

    // The next adapter goes straight to the EU.
    f.calls.length = 0;
    await verkadaAdapter(API_KEY, { fetch: f.fn }).liveUrl(CAM);
    expect(f.calls.map((c) => new URL(c.url).origin)).toEqual([VERKADA_REGIONS.eu]);
  });

  it("settings.region pins the region: no search", async () => {
    const f = stubFetch(verkada({ origin: VERKADA_REGIONS.au }));
    await verkadaAdapter(API_KEY, { fetch: f.fn, region: "au" }).liveUrl(CAM);
    expect(f.calls.map((c) => new URL(c.url).origin)).toEqual([VERKADA_REGIONS.au, VERKADA_REGIONS.au]);
  });

  it("a key no region takes is a 401, and the key went only to Verkada's hosts", async () => {
    const f = stubFetch(() => json(fixture("error-401.json"), 401));
    const e = await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras().catch((x) => x);
    expect(e).toMatchObject({ status: 401 });
    expect(f.calls.map((c) => new URL(c.url).origin)).toEqual(Object.values(VERKADA_REGIONS));
    for (const c of f.calls) expect(new URL(c.url).hostname).toMatch(/(^|\.)verkada(gov)?\.com$/);
  });

  it("an unknown pinned region is ignored (the search runs)", async () => {
    const f = stubFetch(verkada());
    await verkadaAdapter(API_KEY, { fetch: f.fn, region: "mars" }).liveUrl(CAM);
    expect(new URL(f.calls[0]!.url).origin).toBe(VERKADA_REGIONS.us);
  });
});

// ── Cameras, snapshots, live ────────────────────────────────────────────────

describe("cameras", () => {
  it("reads every page while a cursor comes back, at Verkada's page size", async () => {
    const f = stubFetch(verkada());
    const cams = await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras();
    expect(cams).toEqual([
      { id: CAM, name: "Lobby Entrance", online: true },
      { id: "5a6b7c8d-1e2f-4a3b-8c9d-0e1f2a3b4c5d", name: "Garage Gate", online: false },
      { id: "9c8b7a6d-5e4f-4321-9a8b-7c6d5e4f3a2b", name: "Pool Deck", online: true },
    ]);
    const lists = f.calls.filter((c) => c.url.includes("/v2/cameras?"));
    expect(new URL(lists[0]!.url).searchParams.get("limit")).toBe("200");
    expect(new URL(lists[0]!.url).searchParams.get("cursor")).toBeNull();
    expect(new URL(lists[1]!.url).searchParams.get("cursor")).toBe("eyJpZCI6IjVhNmI3YzhkIn0");
  });

  it("stops when a cursor repeats", async () => {
    const f = stubFetch((url) => (url.pathname === "/token" ? json({ token: TOKEN }) : json({ items: [], cursor: "same" })));
    await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras();
    expect(f.calls.filter((c) => c.url.includes("/v2/cameras")).length).toBe(2);
  });

  it("an answer with no list is provider_down; bad JSON too", async () => {
    let f = stubFetch((url) => (url.pathname === "/token" ? json({ token: TOKEN }) : json({ message: "hm" })));
    expect(await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras().catch((x) => x.reason)).toBe("provider_down");
    resetVerkadaTokens();
    f = stubFetch((url) => (url.pathname === "/token" ? json({ token: TOKEN }) : new Response("<html>", { status: 200 })));
    expect(await verkadaAdapter(API_KEY, { fetch: f.fn }).listCameras().catch((x) => x.reason)).toBe("provider_down");
  });

  it("test() reads one camera", async () => {
    const f = stubFetch(verkada());
    expect(await verkadaAdapter(API_KEY, { fetch: f.fn }).test()).toEqual({ ok: true });
    expect(new URL(f.calls.at(-1)!.url).searchParams.get("limit")).toBe("1");
  });

  it("passes the signal to every fetch", async () => {
    const ctl = new AbortController();
    const f = stubFetch(verkada());
    const a = verkadaAdapter(API_KEY, { fetch: f.fn, signal: ctl.signal });
    await a.listCameras();
    await a.snapshot(CAM);
    await a.liveUrl(CAM);
    for (const c of f.calls) expect(c.signal).toBe(ctl.signal);
  });
});

describe("snapshots", () => {
  it("the low-res thumbnail for the camera, as bytes and type", async () => {
    const f = stubFetch(verkada());
    const img = await verkadaAdapter(API_KEY, { fetch: f.fn }).snapshot(CAM);
    expect(img).toEqual({ bytes: JPEG, contentType: "image/jpeg" });
    const u = new URL(f.calls.at(-1)!.url);
    expect(u.pathname).toBe("/v2/cameras/footage/thumbnails");
    expect(u.searchParams.get("camera_id")).toBe(CAM);
    expect(u.searchParams.get("resolution")).toBe("low-res");
  });

  it("a 404 is no snapshot; an unsafe id makes no call", async () => {
    const f = stubFetch(verkada({ extra: (url) => (url.pathname.endsWith("/thumbnails") ? new Response("gone", { status: 404 }) : undefined) }));
    expect(await verkadaAdapter(API_KEY, { fetch: f.fn }).snapshot(CAM)).toBeNull();
    const before = f.calls.length;
    expect(await verkadaAdapter(API_KEY, { fetch: f.fn }).snapshot("../token")).toBeNull();
    expect(f.calls.length).toBe(before);
  });

  it("refuses a non-image or an oversized answer (provider_down), body dropped", async () => {
    for (const res of [
      () => new Response("<svg/>", { status: 200, headers: { "content-type": "image/svg+xml" } }),
      () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
      () => new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(50 * 1024 * 1024) } }),
    ]) {
      const f = stubFetch(verkada({ extra: (url) => (url.pathname.endsWith("/thumbnails") ? res() : undefined) }));
      const e = await verkadaAdapter(API_KEY, { fetch: f.fn }).snapshot(CAM).catch((x) => x);
      expect(e).toBeInstanceOf(ProviderFailure);
      expect(f.cancelled.some((u) => u.includes("/thumbnails"))).toBe(true);
    }
  });

  it("a 500 is ProviderHttpError(500) with the body unread", async () => {
    const f = stubFetch(verkada({ extra: (url) => (url.pathname.endsWith("/thumbnails") ? new Response("internal detail", { status: 500 }) : undefined) }));
    const e = await verkadaAdapter(API_KEY, { fetch: f.fn }).snapshot(CAM).catch((x) => x);
    expect(e).toMatchObject({ status: 500 });
    expect(e.message).not.toContain("internal detail");
  });
});

describe("live", () => {
  it("asks for the footage link with no timestamp and answers Verkada's player URL", async () => {
    const f = stubFetch(verkada());
    const url = await verkadaAdapter(API_KEY, { fetch: f.fn }).liveUrl(CAM);
    expect(url).toBe(fixture("footage-link.json").url);
    const u = new URL(f.calls.at(-1)!.url);
    expect(u.pathname).toBe("/v2/cameras/footage/link");
    expect(u.searchParams.get("camera_id")).toBe(CAM);
    expect(u.searchParams.has("timestamp")).toBe(false);
  });

  it("a link off Verkada's hosts is provider_down, never handed on", async () => {
    const f = stubFetch(verkada({ extra: (url) => (url.pathname.endsWith("/link") ? json({ url: "https://evil.example/x" }) : undefined) }));
    const e = await verkadaAdapter(API_KEY, { fetch: f.fn }).liveUrl(CAM).catch((x) => x);
    expect(e).toBeInstanceOf(ProviderFailure);
  });

  it("an unknown camera (404) is null", async () => {
    const f = stubFetch(verkada({ extra: (url) => (url.pathname.endsWith("/link") ? json({ error_code: "object_not_found" }, 404) : undefined) }));
    expect(await verkadaAdapter(API_KEY, { fetch: f.fn }).liveUrl(CAM)).toBeNull();
  });
});

// ── Through withConnection ──────────────────────────────────────────────────

describe("through withConnection", () => {
  const writes: Array<{ id: string; data: Record<string, unknown> }> = [];
  let keys: any;
  let sealed: string;
  let restore: Array<() => void> = [];
  let mod: { withConnection: typeof import("#core/server/connections/call").withConnection; registerAdapter: typeof import("#core/server/connections").registerAdapter };

  beforeAll(async () => {
    vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage), o));
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async (cmd: any) => {
        writes.push({ id: cmd.id, data: cmd.data });
        return {};
      },
    }));
    const secrets = await import("#core/server/utils/connection-secrets");
    keys = secrets.connectionKeysFrom(randomBytes(32).toString("base64"));
    sealed = secrets.sealCredentials({ apiKey: API_KEY }, "org-1", keys).sealed;
    mod = { withConnection: (await import("#core/server/connections/call")).withConnection, registerAdapter: (await import("#core/server/connections")).registerAdapter };
  });
  afterEach(() => {
    for (const r of restore.reverse()) r();
    restore = [];
    writes.length = 0;
  });

  const row = () => ({ id: "c1", organization: "org-1", category: "cameras", provider: "verkada", status: "active", secret: sealed, settings: null, last_ok_at: null, last_error: null });

  function useFetch(route: Route) {
    const f = stubFetch(route);
    restore.push(
      mod.registerAdapter({
        provider: "verkada",
        credentialFields: [{ key: "apiKey", label: "API key", hint: true }],
        create: (_c, { credentials, signal }) => verkadaAdapter(credentials.apiKey!, { signal, fetch: f.fn }),
      })
    );
    return f;
  }

  it("the registered entry takes the API key field, with its hint", async () => {
    const { adapterEntryOf } = await import("#core/server/connections");
    expect(adapterEntryOf("verkada")?.credentialFields).toEqual([{ key: "apiKey", label: "API key", hint: true }]);
  });

  it("opens the sealed key and exchanges it", async () => {
    const f = useFetch(verkada());
    const out = await mod.withConnection(row(), (a) => (a as any).listCameras(), { keys });
    expect(out).toHaveLength(3);
    expect(f.calls[0]!.headers["x-api-key"]).toBe(API_KEY);
  });

  it("a 401 answers 502 provider_auth and sets the connection failing, with our sentence only", async () => {
    useFetch(() => new Response("Invalid or expired API token. secret-detail", { status: 401 }));
    const e = await mod.withConnection(row(), (a) => (a as any).listCameras(), { keys }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 502, data: { reason: "provider_auth" } });
    expect(e.statusMessage).not.toContain("secret-detail");
    const w = writes.at(-1)!.data;
    expect(w.status).toBe("failing");
    expect(String(w.last_error)).toContain("Verkada refused the saved credentials");
    expect(JSON.stringify(writes)).not.toContain("secret-detail");
  });

  it("a provider that never answers times out: 502 provider_timeout, and the fetch saw the abort", async () => {
    let seen: AbortSignal | undefined;
    restore.push(
      mod.registerAdapter({
        provider: "verkada",
        credentialFields: [{ key: "apiKey", label: "API key", hint: true }],
        create: (_c, { credentials, signal }) => {
          seen = signal;
          return verkadaAdapter(credentials.apiKey!, { signal, fetch: (() => new Promise(() => undefined)) as any });
        },
      })
    );
    const e = await mod.withConnection(row(), (a) => (a as any).snapshot(CAM), { keys, timeoutMs: 20 }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 502, data: { reason: "provider_timeout" } });
    expect(seen?.aborted).toBe(true);
  });
});
