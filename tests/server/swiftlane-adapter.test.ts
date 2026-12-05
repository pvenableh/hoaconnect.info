/**
 * The Swiftlane adapter (docs/spec-connections.md, "Adapters"; Build order 3),
 * against stubbed fetch and the fixtures in tests/fixtures/swiftlane/ (the
 * real shapes from the 2026-12-05 live check, every value invented).
 *
 * Covered: the base URL, the `api-token` header and the signal on every
 * fetch; the `{ data: { … }, metadata: { has_next } }` envelope; events (the
 * `*_id_str` ids, RFC 1123 times, results and methods, motion left out),
 * people (units from tenants/), doors (from sites/); paging; a photo from the
 * feed's signed S3 URL, remembered or found again in the feed, never with the
 * token and never off the bucket; non-2xx → ProviderHttpError with the body
 * unread; a bad answer → provider_down; and through withConnection, a timeout
 * and a 401 that sets the connection `failing`.
 */
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SWIFTLANE_BASE_URL,
  SWIFTLANE_PHOTO_SEARCH_PAGES,
  clearSwiftlanePhotoMemory,
  sniffImageType,
  swiftlaneAdapter,
  swiftlaneDoorOf,
  swiftlaneEventOf,
  swiftlanePersonOf,
  swiftlanePhotoTarget,
  swiftlaneUnitOf,
} from "#core/server/connections/swiftlane";
import { ProviderFailure, ProviderHttpError } from "#core/server/connections/call";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

const FIX = join(__dirname, "..", "fixtures", "swiftlane");
const fixture = (name: string) => JSON.parse(readFileSync(join(FIX, name), "utf8"));
const TOKEN = "test-token-not-real-0000";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const PHOTO_HOST = "prod-sp-workspaces.s3.amazonaws.com";

/** Event ids in the fixture, newest first. */
const EV = {
  faceGranted: "1063321738511342901",
  unrecognized: "1063321738511342900",
  motion: "1063321738511342899",
  exitButton: "1063321738511342898",
  pin: "1063321738511342897",
  visitor: "1063321738511342896",
  incorrectPin: "1063321738511342895",
  denied: "1063321738511342894",
  mobile: "1063321738511342893",
} as const;
const DOOR = "1000000000000000824";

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
/** S3 serves the photos as octet-stream. */
const s3Image = (bytes: Uint8Array = JPEG, type = "binary/octet-stream") =>
  new Response(bytes, { status: 200, headers: { "content-type": type, "content-length": String(bytes.byteLength) } });

/** The fixtures, served at their real paths; every photo on the bucket answers JPEG bytes. */
function fixtureRoutes(extra: Route = () => undefined): Route {
  return (url) => {
    const own = extra(url);
    if (own) return own;
    const p = url.pathname.replace("/api/v1/", "");
    if (url.origin === "https://admin.swiftlane.com") {
      if (p === "event-feed/") return json(fixture("event-feed.page1.json"));
      if (p === "users/") return json(fixture("users.page1.json"));
      if (p === "tenants/") return json(fixture("tenants.json"));
      if (p === "sites/") return json(fixture("sites.json"));
    }
    if (url.hostname === PHOTO_HOST) return s3Image();
    return undefined;
  };
}

function adapter(route: Route = fixtureRoutes(), signal = new AbortController().signal, token = TOKEN) {
  const f = stubFetch(route);
  return { a: swiftlaneAdapter(token, { fetch: f.fn, signal }), ...f };
}

const feedRow = (id: string) => (fixture("event-feed.page1.json").data.events_feed as any[]).find((r) => r.id_str === id);
const feed = (rows: unknown[], hasNext = false) => json({ data: { events_feed: rows }, metadata: { has_next: hasNext, has_prev: false, total_count: rows.length } });

beforeEach(() => clearSwiftlanePhotoMemory());

describe("every call", () => {
  it("goes to the base URL with the api-token header, the signal, JSON accepted, and no redirects", async () => {
    const signal = new AbortController().signal;
    const { a, calls } = adapter(fixtureRoutes(), signal);
    await a.listEvents({});
    await a.listPeople({});
    await a.listDoors();
    await a.test();
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/api/v1/event-feed/", "/api/v1/users/", "/api/v1/tenants/", "/api/v1/sites/", "/api/v1/users/"]);
    for (const c of calls) {
      expect(c.url.startsWith(SWIFTLANE_BASE_URL)).toBe(true);
      // Every path keeps its trailing slash: without it Swiftlane answers 308 to http://.
      expect(new URL(c.url).pathname.endsWith("/")).toBe(true);
      expect(c.headers["api-token"]).toBe(TOKEN);
      expect(c.headers.accept).toBe("application/json");
      expect(c.signal).toBe(signal);
      expect(c.redirect).toBe("error");
    }
  });

  it("a non-2xx throws ProviderHttpError with the status only, and the body is dropped unread", async () => {
    // 401 without a token, 403 with a wrong one (both seen live); the rest for safety.
    for (const status of [401, 403, 429, 500, 503]) {
      const { a, cancelled } = adapter(() => new Response("secret error body: internal stack", { status }));
      const e = await a.listEvents({}).catch((x) => x);
      expect(e).toBeInstanceOf(ProviderHttpError);
      expect(e.status).toBe(status);
      expect(JSON.stringify({ ...e, message: e.message })).not.toContain("secret error body");
      expect(cancelled.length).toBe(1);
    }
  });

  it("an answer that is not JSON, or not the data envelope, is provider_down", async () => {
    const notJson = adapter(() => new Response("<html>", { status: 200 }));
    await expect(notJson.a.listEvents({})).rejects.toMatchObject({ reason: "provider_down" });
    const bare = adapter(() => json([{ id_str: "1" }]));
    await expect(bare.a.listPeople({})).rejects.toBeInstanceOf(ProviderFailure);
    const wrongName = adapter(() => json({ data: { results: [] }, metadata: {} }));
    await expect(wrongName.a.listDoors()).rejects.toMatchObject({ reason: "provider_down" });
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
  it("reads event-feed/ with page and per_page and maps each event, motion as its own result", async () => {
    const { a, calls } = adapter();
    const out = await a.listEvents({ perPage: 9 });
    const u = new URL(calls[0]!.url);
    expect(u.pathname).toBe("/api/v1/event-feed/");
    expect(u.searchParams.get("page")).toBe("1");
    expect(u.searchParams.get("per_page")).toBe("9");
    expect(out.next).toBe("2");
    const ev = (id: string, at: string, person: { id: string; name: string } | null, method: string, result: string, hasPhoto: boolean) => ({
      id,
      at,
      door: "Main Door",
      doorId: DOOR,
      person,
      method,
      result,
      hasPhoto,
    });
    const A = { id: "1000000000000000101", name: "Resident A" };
    const B = { id: "1000000000000000102", name: "Resident B" };
    const C = { id: "1000000000000000103", name: "Resident C" };
    expect(out.events).toEqual([
      ev(EV.faceGranted, "2026-12-05T12:28:10.000Z", A, "face", "granted", true),
      ev(EV.unrecognized, "2026-12-05T12:20:02.000Z", null, "face", "denied", true),
      ev(EV.motion, "2026-12-05T12:10:44.000Z", null, "motion", "motion", true),
      ev(EV.exitButton, "2026-12-05T11:58:31.000Z", null, "exit", "granted", false),
      ev(EV.pin, "2026-12-05T11:40:00.000Z", B, "pin", "granted", true),
      ev(EV.visitor, "2026-12-05T11:31:12.000Z", A, "visitor", "granted", true),
      ev(EV.incorrectPin, "2026-12-05T11:02:09.000Z", null, "pin", "denied", true),
      ev(EV.denied, "2026-12-05T10:45:57.000Z", C, "face", "denied", true),
      ev(EV.mobile, "2026-12-05T10:30:00.000Z", B, "mobile", "granted", false),
    ]);
  });

  it("the cursor is the page number; per_page is clamped to 1–100 (Swiftlane's own cap)", async () => {
    const { a, calls } = adapter();
    await a.listEvents({ cursor: "3", perPage: 500 });
    await a.listEvents({ cursor: "nonsense", perPage: 0 });
    expect(new URL(calls[0]!.url).searchParams.get("page")).toBe("3");
    expect(new URL(calls[0]!.url).searchParams.get("per_page")).toBe("100");
    expect(new URL(calls[1]!.url).searchParams.get("page")).toBe("1");
    expect(new URL(calls[1]!.url).searchParams.get("per_page")).toBe("25");
  });

  it("door, result and since filter the page (the feed takes no filters)", async () => {
    const { a, calls } = adapter();
    expect((await a.listEvents({ door: DOOR })).events).toHaveLength(9);
    expect((await a.listEvents({ door: "1000000000000000999" })).events).toEqual([]);
    expect((await a.listEvents({ result: "denied" })).events.map((e) => e.id)).toEqual([EV.unrecognized, EV.incorrectPin, EV.denied]);
    expect((await a.listEvents({ result: "motion" })).events.map((e) => e.id)).toEqual([EV.motion]);
    expect((await a.listEvents({ since: "2026-12-05T11:40:00Z" })).events.map((e) => e.id)).toEqual([EV.faceGranted, EV.unrecognized, EV.motion, EV.exitButton, EV.pin]);
    // Nothing but page and per_page is sent.
    for (const c of calls) expect([...new URL(c.url).searchParams.keys()]).toEqual(["page", "per_page"]);
  });

  it("next comes from metadata.has_next", async () => {
    const body = fixture("event-feed.page1.json");
    body.metadata.has_next = false;
    const { a } = adapter(() => json(body));
    expect((await a.listEvents({})).next).toBeNull();
  });
});

describe("the readers", () => {
  it("events: ids from the _str fields only, never the unsafe numbers", () => {
    const row = feedRow(EV.faceGranted);
    expect(String(row.id)).not.toBe(EV.faceGranted); // parsed as a number, it has already lost digits
    expect(swiftlaneEventOf({ ...row, id_str: "None" })).toBeNull();
    expect(swiftlaneEventOf({ ...row, created_at: "not a date" })).toBeNull();
    expect(swiftlaneEventOf({ ...row, access_point_id_str: "None" })?.doorId).toBeNull();
    expect(swiftlaneEventOf({ ...row, access_type: "Some New Way" })?.method).toBe("some_new_way");
  });

  it("events: an exit button names itself in employee_name, but is no person", () => {
    expect(swiftlaneEventOf(feedRow(EV.exitButton))?.person).toBeNull();
  });

  it("events: motion is its own result, with no person", () => {
    expect(swiftlaneEventOf(feedRow(EV.motion))).toMatchObject({ result: "motion", method: "motion", person: null, hasPhoto: true });
    expect(swiftlaneEventOf({ ...feedRow(EV.motion), access_status: null })).toBeNull();
  });

  it("people: name parts, status, unit by id", () => {
    const [a, b, c] = fixture("users.page1.json").data.users;
    const units = new Map([["1000000000000000101", "101"]]);
    expect(swiftlanePersonOf(a, units)).toEqual({ id: "1000000000000000101", name: "Resident A", email: "a@example.com", unit: "101", active: true });
    expect(swiftlanePersonOf(b, units)?.active).toBe(true); // Invite Sent
    expect(swiftlanePersonOf(c, units)).toMatchObject({ unit: null, active: false }); // Deactivated
    expect(swiftlanePersonOf({ ...a, id_str: "None" })).toBeNull();
    expect(swiftlanePersonOf({ ...a, first_name: null, last_name: null })?.name).toBe("a@example.com");
  });

  it("units: the part of display_name before its colon", () => {
    expect(swiftlaneUnitOf({ display_name: "204: Household B", name: "Household B" })).toBe("204");
    expect(swiftlaneUnitOf({ display_name: "Penthouse", name: "x" })).toBe("Penthouse");
    expect(swiftlaneUnitOf({ display_name: null, name: "Household C" })).toBe("Household C");
  });

  it("doors", () => {
    const ap = fixture("sites.json").data.sites[0].access_points[0];
    expect(swiftlaneDoorOf(ap)).toEqual({ id: DOOR, name: "Main Door" });
    expect(swiftlaneDoorOf({ ...ap, short_name: null })).toEqual({ id: DOOR, name: "Main Door" });
    expect(swiftlaneDoorOf({ ...ap, short_name: null, description: null })).toEqual({ id: DOOR, name: "Door 0824" });
    expect(swiftlaneDoorOf({ ...ap, id_str: "None" })).toBeNull();
  });
});

describe("listPeople", () => {
  it("reads users/ and names each unit from the tenants' user lists", async () => {
    const { a, calls } = adapter();
    const out = await a.listPeople({});
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/api/v1/users/", "/api/v1/tenants/"]);
    expect(new URL(calls[0]!.url).searchParams.get("per_page")).toBe("50");
    expect(out).toEqual({
      items: [
        { id: "1000000000000000101", name: "Resident A", email: "a@example.com", unit: "101", active: true },
        { id: "1000000000000000102", name: "Resident B", email: "b@example.com", unit: "204", active: true },
        { id: "1000000000000000103", name: "Resident C", email: "c@example.com", unit: null, active: false },
      ],
      next: null,
    });
  });

  it("follows tenants' has_next, at most three pages; an empty users page reads no tenants", async () => {
    const tenants = fixture("tenants.json");
    tenants.metadata.has_next = true;
    const many = adapter(fixtureRoutes((u) => (u.pathname === "/api/v1/tenants/" ? json(tenants) : undefined)));
    await many.a.listPeople({});
    expect(many.calls.filter((c) => c.url.includes("/tenants/")).map((c) => new URL(c.url).searchParams.get("page"))).toEqual(["1", "2", "3"]);
    const none = adapter(() => json({ data: { users: [] }, metadata: { has_next: false } }));
    expect(await none.a.listPeople({})).toEqual({ items: [], next: null });
    expect(none.calls).toHaveLength(1);
  });
});

describe("personUnits", () => {
  it("maps each tenant's users to its unit, from tenants/ only", async () => {
    const { a, calls } = adapter();
    expect(await a.personUnits!()).toEqual({ "1000000000000000101": "101", "1000000000000000102": "204" });
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/api/v1/tenants/"]);
  });
});

describe("listDoors", () => {
  it("reads every site's access points from sites/", async () => {
    const { a, calls } = adapter();
    expect(await a.listDoors()).toEqual([{ id: DOOR, name: "Main Door" }]);
    expect(calls.map((c) => c.url)).toEqual([`${SWIFTLANE_BASE_URL}sites/?page=1&per_page=100`]);
  });
});

describe("eventPhoto", () => {
  it("a photo the feed listed is fetched from its signed URL, with no second feed read and no token", async () => {
    const { a, calls } = adapter();
    await a.listEvents({});
    const img = await a.eventPhoto(EV.faceGranted);
    expect(img?.contentType).toBe("image/jpeg");
    expect([...(img?.bytes ?? [])]).toEqual([...JPEG]);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe(feedRow(EV.faceGranted).photo_path);
    expect(new URL(calls[1]!.url).hostname).toBe(PHOTO_HOST);
    expect(calls[1]!.headers["api-token"]).toBeUndefined();
    expect(calls[1]!.redirect).toBe("error");
  });

  it("a photo not remembered is found in the feed's pages of 100, up to the limit", async () => {
    const { a, calls } = adapter();
    expect((await a.eventPhoto(EV.denied))?.contentType).toBe("image/jpeg");
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/api/v1/event-feed/", new URL(feedRow(EV.denied).photo_path).pathname]);
    expect(new URL(calls[0]!.url).searchParams.get("per_page")).toBe("100");

    clearSwiftlanePhotoMemory();
    const other = { ...feedRow(EV.pin), id_str: "1000000000000000555" };
    const far = adapter((u) => (u.pathname === "/api/v1/event-feed/" ? feed([other], true) : undefined));
    expect(await far.a.eventPhoto(EV.denied)).toBeNull();
    expect(far.calls).toHaveLength(SWIFTLANE_PHOTO_SEARCH_PAGES);
    const short = adapter((u) => (u.pathname === "/api/v1/event-feed/" ? feed([other], false) : undefined));
    expect(await short.a.eventPhoto(EV.denied)).toBeNull();
    expect(short.calls).toHaveLength(1);
  });

  it("with a hint, the search starts at the page the event was listed on", async () => {
    const pages: string[] = [];
    const target = feedRow(EV.denied);
    const { a } = adapter(
      fixtureRoutes((u) => {
        if (u.pathname !== "/api/v1/event-feed/") return undefined;
        const page = u.searchParams.get("page")!;
        pages.push(page);
        // Newer events pushed it one page further than where it was listed.
        return page === "8" ? feed([target], true) : feed([{ ...feedRow(EV.pin), id_str: `1000000000000000${page.padStart(3, "0")}` }], true);
      })
    );
    expect((await a.eventPhoto(EV.denied, { near: 625 }))?.contentType).toBe("image/jpeg");
    expect(pages).toEqual(["7", "8"]);
    for (const c of pages) expect(c).not.toBe("1");
  });

  it("a hint of 0, negative or not a whole number searches from the first page", async () => {
    for (const near of [0, -5, 2.5, null]) {
      clearSwiftlanePhotoMemory();
      const { a, calls } = adapter();
      await a.eventPhoto(EV.denied, { near });
      expect(new URL(calls[0]!.url).searchParams.get("page")).toBe("1");
    }
  });

  it("photos are remembered per token: another connection does not get this one's URL", async () => {
    const one = adapter();
    await one.a.listEvents({});
    const two = adapter(() => feed([]), undefined, "another-token-0000");
    expect(await two.a.eventPhoto(EV.faceGranted)).toBeNull();
    expect(two.calls.map((c) => new URL(c.url).pathname)).toEqual(["/api/v1/event-feed/"]);
  });

  it("null for an event without a photo, a gone image, or an id that is not an id", async () => {
    const { a, calls } = adapter();
    expect(await a.eventPhoto(EV.exitButton)).toBeNull();
    expect(calls).toHaveLength(1);
    const gone = adapter(fixtureRoutes((u) => (u.hostname === PHOTO_HOST ? new Response("", { status: 404 }) : undefined)));
    expect(await gone.a.eventPhoto(EV.faceGranted)).toBeNull();
    const odd = adapter();
    for (const id of ["../users", "ev_1", "", "1".repeat(31)]) expect(await odd.a.eventPhoto(id)).toBeNull();
    expect(odd.calls).toHaveLength(0);
  });

  it("an expired signature is not reused: the feed is read again", async () => {
    const expired = { ...feedRow(EV.faceGranted), photo_path: feedRow(EV.faceGranted).photo_path.replace("Expires=4102444800", "Expires=1000") };
    const { a, calls } = adapter(fixtureRoutes((u) => (u.pathname === "/api/v1/event-feed/" ? feed([expired]) : undefined)));
    await a.listEvents({});
    await a.eventPhoto(EV.faceGranted);
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/api/v1/event-feed/", "/api/v1/event-feed/", new URL(expired.photo_path).pathname]);
  });

  it("refuses a photo URL off the bucket, without fetching it", async () => {
    for (const url of [
      "http://prod-sp-workspaces.s3.amazonaws.com/a.jpg",
      "https://prod-sp-user-photos.s3.amazonaws.com/a.jpg",
      "https://evil.example.com/a.jpg",
      "https://169.254.169.254/latest",
      "https://user:pw@prod-sp-workspaces.s3.amazonaws.com/a.jpg",
      "https://prod-sp-workspaces.s3.amazonaws.com.evil.io/a.jpg",
      "https://admin.swiftlane.com/media/a.jpg",
    ]) {
      const row = { ...feedRow(EV.faceGranted), photo_path: url };
      const { a, calls } = adapter((u) => (u.pathname === "/api/v1/event-feed/" ? feed([row]) : undefined));
      await expect(a.eventPhoto(EV.faceGranted)).rejects.toMatchObject({ reason: "provider_down" });
      expect(calls).toHaveLength(1);
    }
  });

  it("takes the type from the bytes, and refuses what is not an image", async () => {
    const svg = adapter(fixtureRoutes((u) => (u.hostname === PHOTO_HOST ? s3Image(new TextEncoder().encode("<svg/>")) : undefined)));
    await expect(svg.a.eventPhoto(EV.faceGranted)).rejects.toMatchObject({ reason: "provider_down" });
    const html = adapter(fixtureRoutes((u) => (u.hostname === PHOTO_HOST ? s3Image(JPEG, "text/html") : undefined)));
    await expect(html.a.eventPhoto(EV.faceGranted)).rejects.toMatchObject({ reason: "provider_down" });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ok = adapter(fixtureRoutes((u) => (u.hostname === PHOTO_HOST ? s3Image(png, "image/png") : undefined)));
    expect((await ok.a.eventPhoto(EV.faceGranted))?.contentType).toBe("image/png");
  });

  it("the photo target and sniffing rules", () => {
    const signed = "https://prod-sp-workspaces.s3.amazonaws.com/1/failed_access/2/3.jpg?AWSAccessKeyId=A&Signature=S&Expires=1";
    expect(swiftlanePhotoTarget(signed)).toBe(signed);
    expect(swiftlanePhotoTarget("https://prod-sp-workspaces.s3.us-west-2.amazonaws.com/x.jpg")).toBe("https://prod-sp-workspaces.s3.us-west-2.amazonaws.com/x.jpg");
    expect(swiftlanePhotoTarget("https://prod-sp-workspaces.s3.amazonaws.com:8443/x.jpg")).toBeNull();
    expect(swiftlanePhotoTarget("/media/x.jpg")).toBeNull();
    expect(swiftlanePhotoTarget("javascript:alert(1)")).toBeNull();
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(new TextEncoder().encode("RIFF0000WEBPVP8 "))).toBe("image/webp");
    expect(sniffImageType(new Uint8Array([0x3c, 0x73]))).toBeNull();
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
    expect(out).toEqual([{ id: DOOR, name: "Main Door" }]);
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
