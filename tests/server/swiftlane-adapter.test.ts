/**
 * The Swiftlane adapter (docs/spec-connections.md, "Adapters"; Build order 3),
 * against stubbed fetch and the hand-written fixtures in
 * tests/fixtures/swiftlane/ (every shape a guess until the step 6 live check).
 *
 * Covered: the base URL, the `api-token` header and the signal on every
 * fetch; events, people (with tenant names), doors (with the 404 fallback);
 * paging; the loose readers; a photo through the allowed hosts only, the
 * token never sent off Swiftlane; non-2xx → ProviderHttpError with the body
 * unread; a bad answer → provider_down; and through withConnection, a
 * timeout and a 401 that sets the connection `failing`.
 */
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  SWIFTLANE_BASE_URL,
  swiftlaneAdapter,
  swiftlaneDoorOf,
  swiftlaneEventOf,
  swiftlanePersonOf,
  swiftlanePhotoTarget,
} from "#core/server/connections/swiftlane";
import { ProviderFailure, ProviderHttpError } from "#core/server/connections/call";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

const FIX = join(__dirname, "..", "fixtures", "swiftlane");
const fixture = (name: string) => JSON.parse(readFileSync(join(FIX, name), "utf8"));
const TOKEN = "test-token-not-real-0000";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);

interface Call {
  url: string;
  headers: Record<string, string>;
  signal: AbortSignal | undefined;
  redirect: string | undefined;
}

type Route = (url: URL) => Response | Promise<Response> | undefined;

function stubFetch(route: Route) {
  const calls: Call[] = [];
  const cancelled: string[] = [];
  const fn = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), headers: { ...(init.headers as Record<string, string>) }, signal: init.signal ?? undefined, redirect: init.redirect });
    const res = (await route(url)) ?? new Response("not here", { status: 404 });
    // Record a body dropped unread.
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

/** The fixtures, served at their guessed paths. */
function fixtureRoutes(extra: Route = () => undefined): Route {
  return (url) => {
    const p = url.pathname.replace("/api/v1/", "");
    const own = extra(url);
    if (own) return own;
    if (url.origin === "https://admin.swiftlane.com") {
      if (p === "event-feed/") return json(fixture("event-feed.page1.json"));
      if (p === "event-feed/ev_9001/") return json(fixture("event-feed.event.json"));
      if (p === "users/") return json(fixture("users.page1.json"));
      if (p === "tenants/") return json(fixture("tenants.json"));
      if (p === "access-points/") return json(fixture("access-points.json"));
    }
    if (url.toString() === "https://storage.googleapis.com/example-swiftlane-events/ev_9001.jpg") {
      return new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(JPEG.byteLength) } });
    }
    return undefined;
  };
}

function adapter(route: Route = fixtureRoutes(), signal = new AbortController().signal) {
  const f = stubFetch(route);
  return { a: swiftlaneAdapter(TOKEN, { fetch: f.fn, signal }), ...f };
}

describe("every call", () => {
  it("goes to the base URL with the api-token header, the signal, JSON accepted, and no redirects", async () => {
    const signal = new AbortController().signal;
    const { a, calls } = adapter(fixtureRoutes(), signal);
    await a.listEvents({});
    await a.listPeople({});
    await a.listDoors();
    await a.test();
    expect(calls.length).toBeGreaterThanOrEqual(5);
    for (const c of calls) {
      expect(c.url.startsWith(SWIFTLANE_BASE_URL)).toBe(true);
      expect(c.headers["api-token"]).toBe(TOKEN);
      expect(c.headers.accept).toBe("application/json");
      expect(c.signal).toBe(signal);
      expect(c.redirect).toBe("error");
    }
  });

  it("a non-2xx throws ProviderHttpError with the status only, and the body is dropped unread", async () => {
    for (const status of [401, 403, 429, 500, 503]) {
      const { a, cancelled } = adapter(() => new Response("secret error body: internal stack", { status }));
      const e = await a.listEvents({}).catch((x) => x);
      expect(e).toBeInstanceOf(ProviderHttpError);
      expect(e.status).toBe(status);
      expect(JSON.stringify({ ...e, message: e.message })).not.toContain("secret error body");
      expect(cancelled.length).toBe(1);
    }
  });

  it("an answer that is not JSON, or not a list, is provider_down", async () => {
    const notJson = adapter(() => new Response("<html>", { status: 200 }));
    await expect(notJson.a.listEvents({})).rejects.toMatchObject({ reason: "provider_down" });
    const notList = adapter(() => json({ detail: "odd" }));
    await expect(notList.a.listPeople({})).rejects.toBeInstanceOf(ProviderFailure);
  });

  it("an abort reaches the caller as an AbortError (withConnection maps it to provider_timeout)", async () => {
    const ctl = new AbortController();
    const route: Route = () => {
      ctl.abort();
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    };
    const { a } = adapter(route, ctl.signal);
    await expect(a.listEvents({})).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("listEvents", () => {
  it("reads event-feed/ with page and per_page and maps each event", async () => {
    const { a, calls } = adapter();
    const out = await a.listEvents({ perPage: 3 });
    const u = new URL(calls[0]!.url);
    expect(u.pathname).toBe("/api/v1/event-feed/");
    expect(u.searchParams.get("page")).toBe("1");
    expect(u.searchParams.get("per_page")).toBe("3");
    expect(out.next).toBe("2");
    expect(out.events).toEqual([
      { id: "ev_9001", at: "2026-12-03T18:42:10.000Z", door: "Front Lobby", doorId: "ap_front", person: { id: "u_101", name: "Rowan Invented" }, method: "face", result: "granted", hasPhoto: true },
      { id: "ev_9000", at: "2026-12-03T18:30:00.000Z", door: "Garage Gate", doorId: "ap_garage", person: null, method: "pin", result: "denied", hasPhoto: false },
      { id: "ev_8999", at: "2026-12-03T17:05:44.000Z", door: "Front Lobby", doorId: "ap_front", person: { id: "u_102", name: "Sloane Madeup" }, method: "mobile", result: "granted", hasPhoto: false },
    ]);
  });

  it("the cursor is the page number; per_page is clamped to 1–100", async () => {
    const { a, calls } = adapter();
    await a.listEvents({ cursor: "3", perPage: 500 });
    await a.listEvents({ cursor: "nonsense", perPage: 0 });
    expect(new URL(calls[0]!.url).searchParams.get("page")).toBe("3");
    expect(new URL(calls[0]!.url).searchParams.get("per_page")).toBe("100");
    expect(new URL(calls[1]!.url).searchParams.get("page")).toBe("1");
    expect(new URL(calls[1]!.url).searchParams.get("per_page")).toBe("25");
  });

  it("door, result and since filter the page", async () => {
    const { a } = adapter();
    expect((await a.listEvents({ door: "ap_front" })).events.map((e) => e.id)).toEqual(["ev_9001", "ev_8999"]);
    expect((await a.listEvents({ result: "denied" })).events.map((e) => e.id)).toEqual(["ev_9000"]);
    expect((await a.listEvents({ since: "2026-12-03T18:00:00Z" })).events.map((e) => e.id)).toEqual(["ev_9001", "ev_9000"]);
  });

  it("a bare array answer works; next comes from a full page", async () => {
    const rows = fixture("event-feed.page1.json").results;
    const { a } = adapter(() => json(rows));
    expect((await a.listEvents({ perPage: 3 })).next).toBe("2");
    expect((await a.listEvents({ perPage: 10 })).next).toBeNull();
  });

  it("the last page has next null (DRF `next: null`)", async () => {
    const body = { ...fixture("event-feed.page1.json"), next: null };
    const { a } = adapter(() => json(body));
    expect((await a.listEvents({ perPage: 3 })).next).toBeNull();
  });
});

describe("the loose readers (guessed field names)", () => {
  it("events under other names: flat fields, epoch seconds, boolean outcome", () => {
    expect(
      swiftlaneEventOf({ event_id: 77, created_at: 1764787200, door_name: "Side door", door_id: "d9", user_id: "u1", user_name: "Ari Notreal", method: "Card", access_granted: false, photo_url: "https://x.swiftlane.com/p.jpg" })
    ).toEqual({ id: "77", at: "2025-12-03T18:40:00.000Z", door: "Side door", doorId: "d9", person: { id: "u1", name: "Ari Notreal" }, method: "card", result: "denied", hasPhoto: true });
    expect(swiftlaneEventOf({ id: "x" })).toBeNull();
    expect(swiftlaneEventOf({ id: "x", timestamp: "2026-01-01T00:00:00Z", event_type: "unlock_failed" })?.result).toBe("denied");
  });

  it("people: name parts, tenant inline or by id, active from several flags", () => {
    const tenants = new Map([["t1", "Unit 1"]]);
    expect(swiftlanePersonOf({ id: "a", name: "Mae Fake", tenant: { id: "t9", name: "Unit 9" }, status: "suspended" })).toEqual({ id: "a", name: "Mae Fake", email: null, unit: "Unit 9", active: false });
    expect(swiftlanePersonOf({ uuid: "b", first_name: "Lu", tenant_id: "t1", is_suspended: false }, tenants)).toEqual({ id: "b", name: "Lu", email: null, unit: "Unit 1", active: true });
    expect(swiftlanePersonOf({ name: "no id" })).toBeNull();
  });

  it("doors", () => {
    expect(swiftlaneDoorOf({ id: 5, display_name: "Pool gate" })).toEqual({ id: "5", name: "Pool gate" });
    expect(swiftlaneDoorOf({ id: "6" })).toEqual({ id: "6", name: "Door 6" });
    expect(swiftlaneDoorOf({ name: "no id" })).toBeNull();
  });
});

describe("listPeople", () => {
  it("reads users/ and names each unit from tenants/", async () => {
    const { a, calls } = adapter();
    const out = await a.listPeople({});
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/api/v1/users/", "/api/v1/tenants/"]);
    expect(out).toEqual({
      items: [
        { id: "u_101", name: "Rowan Invented", email: "rowan@example.com", unit: "Unit 4A", active: true },
        { id: "u_102", name: "Sloane Madeup", email: "sloane@example.com", unit: "Unit 2C", active: true },
        { id: "u_103", name: "Quinn Fictional", email: "quinn@example.com", unit: null, active: false },
      ],
      next: null,
    });
  });

  it("does not read tenants/ when every user carries its unit", async () => {
    const { a, calls } = adapter(() => json({ next: null, results: [{ id: "u1", name: "A", unit_name: "3B" }] }));
    expect((await a.listPeople({})).items[0]!.unit).toBe("3B");
    expect(calls).toHaveLength(1);
  });
});

describe("listDoors", () => {
  it("reads access-points/", async () => {
    const { a } = adapter();
    expect(await a.listDoors()).toEqual([
      { id: "ap_front", name: "Front Lobby" },
      { id: "ap_garage", name: "Garage Gate" },
    ]);
  });

  it("falls back to doors/ after a 404, and throws 404 when neither exists", async () => {
    const fallback = adapter((u) => (u.pathname === "/api/v1/doors/" ? json([{ id: "d1", name: "Door one" }]) : undefined));
    expect(await fallback.a.listDoors()).toEqual([{ id: "d1", name: "Door one" }]);
    expect(fallback.calls.map((c) => new URL(c.url).pathname)).toEqual(["/api/v1/access-points/", "/api/v1/doors/"]);
    const neither = adapter(() => undefined);
    await expect(neither.a.listDoors()).rejects.toMatchObject({ status: 404 });
  });
});

describe("eventPhoto", () => {
  it("reads the event, then its image, without the token off Swiftlane", async () => {
    const { a, calls } = adapter();
    const img = await a.eventPhoto("ev_9001");
    expect(img?.contentType).toBe("image/jpeg");
    expect([...(img?.bytes ?? [])]).toEqual([...JPEG]);
    expect(calls.map((c) => c.url)).toEqual([
      `${SWIFTLANE_BASE_URL}event-feed/ev_9001/`,
      "https://storage.googleapis.com/example-swiftlane-events/ev_9001.jpg",
    ]);
    expect(calls[1]!.headers["api-token"]).toBeUndefined();
    expect(calls[1]!.redirect).toBe("error");
  });

  it("null for an unknown event, an event without a photo, a missing image, or an id that is not an id", async () => {
    const noPhoto = adapter((u) => (u.pathname === "/api/v1/event-feed/ev_1/" ? json({ id: "ev_1", timestamp: "2026-01-01T00:00:00Z" }) : undefined));
    expect(await noPhoto.a.eventPhoto("ev_1")).toBeNull();
    expect(await noPhoto.a.eventPhoto("ev_unknown")).toBeNull();
    const gone = adapter(fixtureRoutes((u) => (u.hostname === "storage.googleapis.com" ? new Response("", { status: 404 }) : undefined)));
    expect(await gone.a.eventPhoto("ev_9001")).toBeNull();
    const odd = adapter();
    expect(await odd.a.eventPhoto("../users")).toBeNull();
    expect(odd.calls).toHaveLength(0);
  });

  it("refuses a photo URL off the allowed hosts, without fetching it", async () => {
    for (const url of ["http://storage.googleapis.com/a.jpg", "https://evil.example.com/a.jpg", "https://169.254.169.254/latest", "https://user:pw@x.swiftlane.com/a.jpg", "https://swiftlane.com.evil.io/a.jpg"]) {
      const { a, calls } = adapter((u) => (u.pathname === "/api/v1/event-feed/e1/" ? json({ id: "e1", timestamp: "2026-01-01T00:00:00Z", image_url: url }) : undefined));
      await expect(a.eventPhoto("e1")).rejects.toMatchObject({ reason: "provider_down" });
      expect(calls).toHaveLength(1);
    }
  });

  it("sends the token to a Swiftlane-hosted image, and refuses what is not an image", async () => {
    const ok = adapter((u) =>
      u.pathname === "/api/v1/event-feed/e2/"
        ? json({ id: "e2", timestamp: "2026-01-01T00:00:00Z", image_url: "/media/e2.png" })
        : u.pathname === "/media/e2.png"
          ? new Response(JPEG, { headers: { "content-type": "image/png" } })
          : undefined
    );
    expect((await ok.a.eventPhoto("e2"))?.contentType).toBe("image/png");
    expect(ok.calls[1]!.url).toBe("https://admin.swiftlane.com/media/e2.png");
    expect(ok.calls[1]!.headers["api-token"]).toBe(TOKEN);

    const html = adapter(fixtureRoutes((u) => (u.hostname === "storage.googleapis.com" ? new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }) : undefined)));
    await expect(html.a.eventPhoto("ev_9001")).rejects.toMatchObject({ reason: "provider_down" });
  });

  it("the photo target rules", () => {
    expect(swiftlanePhotoTarget("https://cdn.swiftlane.com/x.jpg")).toEqual({ url: "https://cdn.swiftlane.com/x.jpg", withToken: true });
    expect(swiftlanePhotoTarget("https://storage.googleapis.com/b/x.jpg")).toEqual({ url: "https://storage.googleapis.com/b/x.jpg", withToken: false });
    expect(swiftlanePhotoTarget("https://storage.googleapis.com:8443/b/x.jpg")).toBeNull();
    expect(swiftlanePhotoTarget("javascript:alert(1)")).toBeNull();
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
    sealed = secrets.sealCredentials({ token: TOKEN }, "org-1", keys).sealed;
    mod = { withConnection: (await import("#core/server/connections/call")).withConnection, registerAdapter: (await import("#core/server/connections")).registerAdapter };
  });
  afterEach(() => {
    for (const r of restore.reverse()) r();
    restore = [];
    writes.length = 0;
  });

  const row = () => ({ id: "c1", organization: "org-1", category: "access_control", provider: "swiftlane", status: "active", secret: sealed, settings: null, last_ok_at: null, last_error: null });

  /** The registered entry, with the stubbed fetch in place of the real one. */
  function useFetch(route: Route) {
    const f = stubFetch(route);
    restore.push(
      mod.registerAdapter({
        provider: "swiftlane",
        credentialFields: [{ key: "token", label: "API token", hint: true }],
        create: (_c, { credentials, signal }) => swiftlaneAdapter(credentials.token!, { signal, fetch: f.fn }),
      })
    );
    return f;
  }

  it("the registered entry takes the token field, with its hint", async () => {
    const { adapterEntryOf } = await import("#core/server/connections");
    expect(adapterEntryOf("swiftlane")?.credentialFields).toEqual([{ key: "token", label: "API token", hint: true }]);
  });

  it("opens the sealed token and sends it", async () => {
    const f = useFetch(fixtureRoutes());
    const out = await mod.withConnection(row(), (a) => (a as any).listDoors(), { keys });
    expect(out).toHaveLength(2);
    expect(f.calls[0]!.headers["api-token"]).toBe(TOKEN);
  });

  it("a 401 answers 502 provider_auth and sets the connection failing, with our sentence only", async () => {
    useFetch(() => new Response("Invalid token abc", { status: 401 }));
    const e = await mod.withConnection(row(), (a) => (a as any).listEvents({}), { keys }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 502, data: { reason: "provider_auth" } });
    expect(e.statusMessage).not.toContain("Invalid token");
    const w = writes.at(-1)!.data;
    expect(w.status).toBe("failing");
    expect(String(w.last_error)).toContain("Swiftlane refused the saved credentials");
    expect(JSON.stringify(writes)).not.toContain("Invalid token");
  });

  it("a provider that never answers times out: 502 provider_timeout, and the fetch saw the abort", async () => {
    let seen: AbortSignal | undefined;
    useFetch(() => new Promise<Response>(() => undefined));
    restore.push(
      mod.registerAdapter({
        provider: "swiftlane",
        credentialFields: [{ key: "token", label: "API token", hint: true }],
        create: (_c, { credentials, signal }) => {
          seen = signal;
          return swiftlaneAdapter(credentials.token!, { signal, fetch: (() => new Promise(() => undefined)) as any });
        },
      })
    );
    const e = await mod.withConnection(row(), (a) => (a as any).listEvents({}), { keys, timeoutMs: 20 }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 502, data: { reason: "provider_timeout" } });
    expect(seen?.aborted).toBe(true);
  });
});
