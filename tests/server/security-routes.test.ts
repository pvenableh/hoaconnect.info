/**
 * The Building access routes (docs/spec-connections.md, "Routes", "Who sees
 * what"): GET /api/org/security/access/{events, events/:id/photo, people,
 * doors}, and the camera routes (Build order 5): GET
 * /api/org/security/cameras, cameras/:id/snapshot and cameras/:id/live.
 *
 * Covered: who gets 404 (and that they all get the same one, with nothing
 * logged); the `security` module and the `connection_access` add-on, checked
 * after who; which connection is read; exactly one view row per request,
 * written before the answer, and a failed write failing the request; the
 * photo's headers and subject; provider errors mapped without their bodies;
 * the 30-second list cache (hits still log, photos never cached, cleared by
 * new credentials and by a pause).
 *
 * Against an in-memory community (ideas-db's small Directus), with the demo
 * adapter, and the Swiftlane adapter against stubbed fetch.
 */
import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RELATIONS, readSpec, stubIdeaGlobals, ev } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

const ORG = "org-1";
const OTHER = "org-2";
const KEY = randomBytes(32).toString("base64");
const TOKEN = "test-token-not-real-1111";

Object.assign(RELATIONS, {
  hoa_connections: { organization: "hoa_organizations", user_created: "directus_users" },
  hoa_connection_views: { organization: "hoa_organizations", connection: "hoa_connections", user: "directus_users" },
});

interface Who {
  userId: string | null;
  memberId: string | null;
  first_name?: string;
  last_name?: string;
  status: "active" | "pending" | null;
  admin?: boolean;
  board?: boolean;
  security?: boolean;
}

const WHO = {
  admin: { userId: "uA", memberId: "mA", first_name: "Ada", last_name: "Admin", status: "active", admin: true },
  helper: { userId: "uS", memberId: "mS", first_name: "Sam", last_name: "Security", status: "active", security: true },
  board: { userId: "uB", memberId: "mB", first_name: "Bo", last_name: "Board", status: "active", board: true },
  member: { userId: "uM", memberId: "mM", first_name: "Mo", last_name: "Member", status: "active" },
  pendingHelper: { userId: "uP", memberId: "mP", first_name: "Pat", last_name: "Pending", status: "pending", security: true },
  outsider: { userId: "uX", memberId: null, status: null },
  nobody: { userId: null, memberId: null, status: null },
} satisfies Record<string, Who>;

const state: any = { who: WHO.admin, db: {}, storage: {}, requests: [] };
const as = (who: keyof typeof WHO) => (state.who = WHO[who]);

function contextOf(who: Who, orgId: string) {
  const here = orgId === ORG && !!who.memberId;
  const active = here && who.status === "active";
  const admin = here && !!who.admin;
  return {
    orgId,
    membershipId: here ? who.memberId : null,
    active,
    residency: "none",
    hats: { admin, board: active && !!who.board, manager: false },
    areas: { security: { canWork: admin || (active && !!who.security), isNotified: false } },
  };
}

let seal: (creds: Record<string, string>, orgId: string) => { sealed: string; keyVersion: number };

function conn(id: string, org: string, extra: Record<string, unknown> = {}, creds: Record<string, string> = {}) {
  const s = seal(creds, org);
  return {
    id, organization: org, category: "access_control", provider: "demo", label: "Front entrance", status: "active",
    secret: s.sealed, key_version: s.keyVersion, secret_hint: null, settings: null, last_ok_at: null, last_error: null,
    user_created: "uA", date_created: "2026-11-01T00:00:00.000Z", date_updated: "2026-11-01T00:00:00.000Z", ...extra,
  };
}

function db(): Record<string, any[]> {
  const people = Object.values(WHO as Record<string, Who>).filter((w) => w.userId);
  return {
    directus_users: people.map((w) => ({ id: w.userId, first_name: w.first_name ?? null, last_name: w.last_name ?? null })),
    hoa_organizations: [
      { id: ORG, slug: "oak", active_addons: { connection_access: true }, modules: {}, is_demo: false },
      { id: OTHER, slug: "elm", active_addons: { connection_access: true }, modules: {}, is_demo: false },
    ],
    hoa_connections: [
      conn("c-access", ORG),
      conn("c-cams", ORG, { category: "cameras", label: "Lobby cameras", date_created: "2026-10-01T00:00:00.000Z" }),
      conn("c-foreign", OTHER, { label: "Their gate" }),
    ],
    hoa_connection_views: [],
  };
}

type Handler = (e: any) => Promise<any>;
const h: Record<string, Handler> = {};
let mod: {
  registerAdapter: typeof import("#core/server/connections").registerAdapter;
  swiftlaneAdapter: typeof import("#core/server/connections/swiftlane").swiftlaneAdapter;
  demoAccessAdapter: typeof import("#core/server/connections/demo").demoAccessAdapter;
  cache: typeof import("#core/server/connections/list-cache");
  pauseConnections: typeof import("#core/server/connections/pause").pauseConnections;
};
let patchRoute: Handler;
/** A demo event that has a photo. */
let PHOTO_ID = "";
let deleteRoute: Handler;

beforeAll(async () => {
  stubIdeaGlobals(state);
  vi.stubGlobal("useRuntimeConfig", () => ({ connectionsSecretKey: KEY, public: {} }));
  vi.stubGlobal("setResponseHeader", (e: any, name: string, value: string) => ((e.__headers ??= {})[name] = value));
  vi.stubGlobal("getRoleContextWith", async (_e: any, orgId: string, specs: Record<string, any>) => {
    state.requests.push("batch+context");
    const rows = Object.fromEntries(Object.entries(specs).map(([k, spec]) => [k, readSpec(state.db, spec)]));
    const context = contextOf(state.who, orgId);
    return { context, allowed: context.active, rows };
  });
  const base = (globalThis as any).getTypedDirectus as () => { request: (cmd: any) => Promise<any> };
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (cmd: any) => {
      if (state.failWrite && cmd.cmd === state.failWrite.cmd && cmd.collection === state.failWrite.collection) {
        state.failWrite = null;
        throw new Error("write failed");
      }
      if (cmd?.cmd === "create" && cmd.collection === "hoa_connection_views") {
        state.order.push("view");
        return base().request({ ...cmd, data: { ...cmd.data, date_created: new Date().toISOString() } });
      }
      return base().request(cmd);
    },
  }));

  const secrets = await import("#core/server/utils/connection-secrets");
  seal = (creds, orgId) => secrets.sealCredentials(creds, orgId, secrets.connectionKeysFrom(KEY));
  mod = {
    registerAdapter: (await import("#core/server/connections")).registerAdapter,
    swiftlaneAdapter: (await import("#core/server/connections/swiftlane")).swiftlaneAdapter,
    demoAccessAdapter: (await import("#core/server/connections/demo")).demoAccessAdapter,
    cache: await import("#core/server/connections/list-cache"),
    pauseConnections: (await import("#core/server/connections/pause")).pauseConnections,
  };
  const feed = await mod.demoAccessAdapter().listEvents({ perPage: 100 });
  PHOTO_ID = feed.events.find((e) => e.hasPhoto)!.id;
  h.events = (await import("#core/server/api/org/security/access/events.get")).default as Handler;
  h.photo = (await import("#core/server/api/org/security/access/events/[id]/photo.get")).default as Handler;
  h.people = (await import("#core/server/api/org/security/access/people.get")).default as Handler;
  h.doors = (await import("#core/server/api/org/security/access/doors.get")).default as Handler;
  patchRoute = (await import("#core/server/api/org/connections/[id].patch")).default as Handler;
  deleteRoute = (await import("#core/server/api/org/connections/[id].delete")).default as Handler;
});

let restore: Array<() => void> = [];
beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  state.requests = [];
  state.order = [];
  state.failWrite = null;
  mod.cache.resetListCache();
});
afterEach(() => {
  for (const r of restore.reverse()) r();
  restore = [];
  vi.restoreAllMocks();
});

const withEvent = (o: { params?: any; query?: any }) => Object.assign(ev(o), { context: {} });
async function call(route: "events" | "photo" | "people" | "doors", query: Record<string, unknown> = {}, id?: string) {
  const e = withEvent({ query: { orgId: ORG, ...query }, params: id ? { id } : {} });
  const body = await h[route]!(e);
  state.order.push("answer");
  return { body, headers: (e as any).__headers ?? {} };
}
const views = () => state.db.hoa_connection_views as any[];
const row = (id: string) => state.db.hoa_connections.find((c: any) => c.id === id);

/** A provider whose every adapter call is counted: the demo access adapter under `demo`. */
function countingDemo(overrides: Record<string, unknown> = {}) {
  const counts: Record<string, number> = { listEvents: 0, listPeople: 0, listDoors: 0, eventPhoto: 0 };
  restore.push(
    mod.registerAdapter({
      provider: "demo",
      credentialFields: [],
      create: () => {
        const d = mod.demoAccessAdapter();
        const wrap = <K extends keyof typeof counts>(k: K, fn: (...a: any[]) => any) => (...a: any[]) => {
          counts[k]!++;
          return fn(...a);
        };
        return {
          ...d,
          listEvents: wrap("listEvents", d.listEvents),
          listPeople: wrap("listPeople", d.listPeople),
          listDoors: wrap("listDoors", d.listDoors),
          eventPhoto: wrap("eventPhoto", d.eventPhoto),
          ...overrides,
        } as any;
      },
    })
  );
  return counts;
}

/** Swiftlane, registered with a stubbed fetch, as the community's access connection. */
function swiftlaneAnswering(route: (url: URL) => Response) {
  const calls: string[] = [];
  const fetchStub = (async (input: string | URL) => {
    calls.push(String(input));
    return route(new URL(String(input)));
  }) as typeof fetch;
  restore.push(
    mod.registerAdapter({
      provider: "swiftlane",
      credentialFields: [{ key: "token", label: "API token", hint: true }],
      create: (_c, { credentials, signal }) => mod.swiftlaneAdapter(credentials.token!, { signal, fetch: fetchStub }),
    })
  );
  state.db.hoa_connections = state.db.hoa_connections.filter((c: any) => c.id !== "c-access");
  state.db.hoa_connections.push(conn("c-swift", ORG, { provider: "swiftlane", label: "Swiftlane" }, { token: TOKEN }));
  return calls;
}

const ROUTES = [
  () => call("events"),
  () => call("photo", {}, PHOTO_ID),
  () => call("people"),
  () => call("doors"),
] as const;

// ── Who ─────────────────────────────────────────────────────────────────────

describe("who may read door data", () => {
  it("401 without a session", async () => {
    as("nobody");
    for (const r of ROUTES) await expect(r()).rejects.toMatchObject({ statusCode: 401 });
  });

  it("a member, a board seat, an outsider and a pending helper get the same 404 from every route, and nothing is logged", async () => {
    const answers = new Set<string>();
    for (const who of ["member", "board", "outsider", "pendingHelper"] as const) {
      as(who);
      for (const r of ROUTES) {
        const e = await r().catch((x) => x);
        answers.add(JSON.stringify({ s: e.statusCode, m: e.statusMessage, d: e.data ?? null }));
      }
      // Bad input does not change the answer: who comes first.
      const bad = await call("events", { result: "maybe", perPage: "x" }).catch((x) => x);
      answers.add(JSON.stringify({ s: bad.statusCode, m: bad.statusMessage, d: bad.data ?? null }));
    }
    expect([...answers]).toEqual([JSON.stringify({ s: 404, m: "Not found", d: null })]);
    expect(views()).toEqual([]);
  });

  it("the same 404 when the module is off or the add-on is missing: who is checked first", async () => {
    state.db.hoa_organizations[0].modules = { security: false };
    as("member");
    const off = await call("events").catch((x) => x);
    expect([off.statusCode, off.data]).toEqual([404, undefined]);
    state.db.hoa_organizations[0].modules = {};
    state.db.hoa_organizations[0].active_addons = {};
    const unpaid = await call("events").catch((x) => x);
    expect([unpaid.statusCode, unpaid.data]).toEqual([404, undefined]);
  });

  it("an admin and a security helper read every route", async () => {
    for (const who of ["admin", "helper"] as const) {
      as(who);
      for (const r of ROUTES) await expect(r()).resolves.toBeTruthy();
    }
  });

  it("an admin of this community learns nothing of another", async () => {
    await expect(call("events", { orgId: OTHER })).rejects.toMatchObject({ statusCode: 404 });
    expect(views()).toEqual([]);
  });

  it("by slug, in one read with the role context and the org gate (then only the outcome and the view are written)", async () => {
    await call("doors", { orgId: undefined, slug: "oak" });
    expect(state.requests).toEqual(["batch+context", "update:hoa_connections", "create:hoa_connection_views"]);
  });
});

describe("the module and the add-on", () => {
  it("module `security` off: 404 module_off, nothing logged", async () => {
    state.db.hoa_organizations[0].modules = { security: false };
    for (const r of ROUTES) await expect(r()).rejects.toMatchObject({ statusCode: 404, data: { reason: "module_off", module: "security" } });
    expect(views()).toEqual([]);
  });

  it("without connection_access: 402 addon_required, nothing logged", async () => {
    state.db.hoa_organizations[0].active_addons = { connection_cameras: true };
    for (const r of ROUTES) await expect(r()).rejects.toMatchObject({ statusCode: 402, data: { reason: "addon_required", addon: "connection_access" } });
    expect(views()).toEqual([]);
  });
});

describe("which connection", () => {
  it("none: 404 no_connection", async () => {
    state.db.hoa_connections = state.db.hoa_connections.filter((c: any) => c.id !== "c-access");
    await expect(call("events")).rejects.toMatchObject({ statusCode: 404, data: { reason: "no_connection" } });
  });

  it("two: the oldest that is not paused", async () => {
    state.db.hoa_connections.push(conn("c-older-paused", ORG, { status: "paused", date_created: "2026-01-01T00:00:00.000Z" }));
    state.db.hoa_connections.push(conn("c-newer", ORG, { date_created: "2026-11-20T00:00:00.000Z" }));
    const { body } = await call("doors");
    expect(body.connection).toEqual({ id: "c-access", label: "Front entrance", provider: "demo" });
    expect(views()[0].connection).toBe("c-access");
  });

  it("only a paused one: 409 connection_paused, nothing logged", async () => {
    row("c-access").status = "paused";
    for (const r of ROUTES) await expect(r()).rejects.toMatchObject({ statusCode: 409, data: { reason: "connection_paused" } });
    expect(views()).toEqual([]);
  });
});

// ── The view log ────────────────────────────────────────────────────────────

describe("one view per request, before the answer", () => {
  it("each route writes exactly one row of its kind, then answers", async () => {
    as("helper");
    const kinds: Array<[keyof typeof h, string, string | null, string | undefined]> = [
      ["events", "event_list", null, undefined],
      ["photo", "event_photo", PHOTO_ID, PHOTO_ID],
      ["people", "people_list", null, undefined],
      ["doors", "door_list", null, undefined],
    ];
    for (const [route, kind, subject, id] of kinds) {
      state.order = [];
      const before = views().length;
      await call(route as any, {}, id);
      expect(views().length).toBe(before + 1);
      expect(views().at(-1)).toMatchObject({ organization: ORG, connection: "c-access", user: "uS", kind, subject });
      expect(state.order).toEqual(["view", "answer"]);
    }
  });

  it("a failed log write fails the request: 503 view_not_logged, no data", async () => {
    for (const r of ROUTES) {
      state.failWrite = { cmd: "create", collection: "hoa_connection_views" };
      const e = await r().catch((x) => x);
      expect(e).toMatchObject({ statusCode: 503, data: { reason: "view_not_logged" } });
    }
    expect(views()).toEqual([]);
  });

  it("a provider failure answers without logging a view", async () => {
    countingDemo({ listDoors: async () => Promise.reject(new Error("boom")) });
    await expect(call("doors")).rejects.toMatchObject({ statusCode: 502 });
    expect(views()).toEqual([]);
  });
});

// ── Routes ──────────────────────────────────────────────────────────────────

describe("GET events", () => {
  it("a page, newest first, with the next cursor", async () => {
    const { body } = await call("events", { perPage: "10" });
    expect(body.events).toHaveLength(10);
    expect(body.next).toBe("10");
    const times = body.events.map((e: any) => Date.parse(e.at));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    const second = await call("events", { perPage: "10", cursor: "10" });
    expect(second.body.events[0].id).not.toBe(body.events[0].id);
  });

  it("door and result filters", async () => {
    const byDoor = await call("events", { door: "door-garage", perPage: "100" });
    expect(byDoor.body.events.length).toBeGreaterThan(0);
    expect(byDoor.body.events.every((e: any) => e.doorId === "door-garage")).toBe(true);
    const denied = await call("events", { result: "denied", perPage: "100" });
    expect(denied.body.events.every((e: any) => e.result === "denied")).toBe(true);
  });

  it("the route filters again when a provider ignores the filters", async () => {
    countingDemo({
      listEvents: async () => ({
        events: [
          { id: "a", at: "2026-12-01T00:00:00Z", door: "A", doorId: "d1", person: null, method: "pin", result: "granted", hasPhoto: false },
          { id: "b", at: "2026-12-01T00:00:00Z", door: "B", doorId: "d2", person: null, method: "pin", result: "denied", hasPhoto: false },
          { id: "c", at: "2026-12-01T00:00:00Z", door: "B", doorId: "d2", person: null, method: "motion", result: "motion", hasPhoto: true },
        ],
        next: null,
      }),
    });
    expect((await call("events", { door: "d2" })).body.events.map((e: any) => e.id)).toEqual(["b", "c"]);
    expect((await call("events", { result: "granted" })).body.events.map((e: any) => e.id)).toEqual(["a"]);
    expect((await call("events", { result: "motion" })).body.events.map((e: any) => e.id)).toEqual(["c"]);
  });

  it("400 bad_filter for a bad result or page size, nothing logged", async () => {
    await expect(call("events", { result: "maybe" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_filter" } });
    await expect(call("events", { perPage: "0" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call("events", { perPage: "abc" })).rejects.toMatchObject({ statusCode: 400 });
    expect(views()).toEqual([]);
  });

  it("perPage is capped at 100", async () => {
    const counts = countingDemo();
    const { body } = await call("events", { perPage: "1000" });
    expect(body.events).toHaveLength(60);
    expect(counts.listEvents).toBe(1);
  });
});

describe("GET events/:id/photo", () => {
  it("the bytes, private and not stored, with the event id as the logged subject", async () => {
    const { body, headers } = await call("photo", {}, PHOTO_ID);
    expect(Buffer.isBuffer(body)).toBe(true);
    expect(body.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(headers).toMatchObject({ "Content-Type": "image/png", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    expect(views()).toEqual([expect.objectContaining({ kind: "event_photo", subject: PHOTO_ID })]);
  });

  it("feed=1: the photo as the feed shows it writes no row (the feed page's own row covers it)", async () => {
    const { body, headers } = await call("photo", { feed: "1" }, PHOTO_ID);
    expect(body.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(headers).toMatchObject({ "Cache-Control": "private, no-store" });
    expect(views()).toEqual([]);
    // Anything but 1 is a photo read on its own, and logged.
    await call("photo", { feed: "0" }, PHOTO_ID);
    expect(views()).toEqual([expect.objectContaining({ kind: "event_photo", subject: PHOTO_ID })]);
  });

  it("an event without a photo: 404 no_photo, nothing logged", async () => {
    // The demo's evt ids without a photo: find one from the feed.
    const { body } = await call("events", { perPage: "100" });
    const plain = body.events.find((e: any) => !e.hasPhoto);
    state.db.hoa_connection_views = [];
    await expect(call("photo", {}, plain.id)).rejects.toMatchObject({ statusCode: 404, data: { reason: "no_photo" } });
    expect(views()).toEqual([]);
  });

  it("near reaches the adapter as the hint; a bad near is 400 before any provider read", async () => {
    const hints: unknown[] = [];
    const counts = countingDemo({ eventPhoto: async (_id: string, hint: unknown) => (hints.push(hint), { bytes: new Uint8Array([0xff, 0xd8, 0xff]), contentType: "image/jpeg" }) });
    await call("photo", { near: "75" }, PHOTO_ID);
    await call("photo", {}, PHOTO_ID);
    expect(hints).toEqual([{ near: 75 }, { near: null }]);
    state.db.hoa_connection_views = [];
    for (const near of ["-1", "2.5", "abc", "100001"]) {
      await expect(call("photo", { near }, PHOTO_ID)).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_filter" } });
    }
    expect(counts.eventPhoto).toBe(0);
    expect(views()).toEqual([]);
  });

  it("never cached: two opens, two provider reads, two views", async () => {
    const counts = countingDemo();
    await call("photo", {}, PHOTO_ID);
    await call("photo", {}, PHOTO_ID);
    expect(counts.eventPhoto).toBe(2);
    expect(views()).toHaveLength(2);
  });
});

describe("GET people and doors", () => {
  it("people, a page at a time", async () => {
    const { body } = await call("people");
    expect(body.people).toHaveLength(12);
    expect(body.people[0]).toMatchObject({ id: "p-01", name: "Ava Bennett" });
    expect(body.next).toBeNull();
  });

  it("doors", async () => {
    const { body } = await call("doors");
    expect(body.doors.map((d: any) => d.id)).toEqual(["door-front", "door-garage", "door-lobby", "door-roof"]);
  });

  it("no answer carries the sealed secret", async () => {
    for (const r of ROUTES.filter((_, i) => i !== 1)) {
      const { body } = await r();
      expect(JSON.stringify(body)).not.toContain("cs1.");
      expect(JSON.stringify(body)).not.toContain("secret");
    }
  });
});

// ── Provider errors ─────────────────────────────────────────────────────────

describe("provider errors, through the Swiftlane adapter", () => {
  it("a 500 answers 502 provider_down with our sentence, never the body", async () => {
    swiftlaneAnswering(() => new Response("Traceback: db at 10.0.0.5 password=hunter2", { status: 500 }));
    for (const r of [() => call("events"), () => call("people"), () => call("doors"), () => call("photo", {}, "1063321738511342901")]) {
      const e = await r().catch((x) => x);
      expect(e).toMatchObject({ statusCode: 502, data: { reason: "provider_down" } });
      expect(JSON.stringify({ m: e.statusMessage, d: e.data })).not.toMatch(/Traceback|hunter2|10\.0\.0\.5/);
    }
    expect(JSON.stringify(state.db.hoa_connections)).not.toMatch(/Traceback|hunter2/);
    expect(views()).toEqual([]);
  });

  it("a 401 answers 502 provider_auth and sets the connection failing", async () => {
    swiftlaneAnswering(() => new Response("bad token", { status: 401 }));
    await expect(call("events")).rejects.toMatchObject({ statusCode: 502, data: { reason: "provider_auth" } });
    expect(row("c-swift").status).toBe("failing");
    expect(row("c-swift").last_error).toContain("Swiftlane refused the saved credentials");
  });

  it("a good answer maps through: the token sent, the view logged", async () => {
    const calls = swiftlaneAnswering((u) =>
      u.pathname === "/api/v1/sites/"
        ? new Response(JSON.stringify({ data: { sites: [{ id_str: "10", access_points: [{ id_str: "11", short_name: "Gate" }] }] }, metadata: { has_next: false } }), { status: 200 })
        : new Response("", { status: 404 })
    );
    const { body } = await call("doors");
    expect(body).toEqual({ connection: { id: "c-swift", label: "Swiftlane", provider: "swiftlane" }, doors: [{ id: "11", name: "Gate" }] });
    expect(calls).toEqual(["https://admin.swiftlane.com/api/v1/sites/?page=1&per_page=100"]);
    expect(views()).toEqual([expect.objectContaining({ kind: "door_list", connection: "c-swift" })]);
  });
});

// ── The cache ───────────────────────────────────────────────────────────────

describe("the 30-second list cache", () => {
  it("a second read within 30 s reuses the answer and still logs the view", async () => {
    const counts = countingDemo();
    await call("doors");
    await call("doors");
    await call("people");
    await call("people");
    await call("events", { perPage: "5" });
    await call("events", { perPage: "5" });
    expect(counts).toMatchObject({ listDoors: 1, listPeople: 1, listEvents: 1 });
    expect(views()).toHaveLength(6);
  });

  it("different parameters are different entries", async () => {
    const counts = countingDemo();
    await call("events", { perPage: "5" });
    await call("events", { perPage: "5", cursor: "5" });
    await call("events", { perPage: "5", result: "denied" });
    await call("events", { perPage: "5", door: "door-front" });
    expect(counts.listEvents).toBe(4);
  });

  it("per community and connection: another community's read is its own", async () => {
    const counts = countingDemo();
    await call("doors");
    state.db.hoa_connections = state.db.hoa_connections.map((c: any) => (c.id === "c-access" ? { ...c, id: "c-access-2" } : c));
    await call("doors");
    expect(counts.listDoors).toBe(2);
  });

  it("expires after 30 s", async () => {
    const counts = countingDemo();
    const t0 = Date.now();
    const spy = vi.spyOn(Date, "now").mockReturnValue(t0);
    await call("doors");
    spy.mockReturnValue(t0 + 29_000);
    await call("doors");
    expect(counts.listDoors).toBe(1);
    spy.mockReturnValue(t0 + 31_000);
    await call("doors");
    expect(counts.listDoors).toBe(2);
  });

  it("a failed read is not kept", async () => {
    let fail = true;
    countingDemo({ listDoors: async () => (fail ? Promise.reject(new Error("down")) : [{ id: "d", name: "D" }]) });
    await expect(call("doors")).rejects.toMatchObject({ statusCode: 502 });
    fail = false;
    expect((await call("doors")).body.doors).toEqual([{ id: "d", name: "D" }]);
  });

  it("replacing the credentials clears the connection's entries (and another instance misses them by the secret's fingerprint)", async () => {
    const counts = countingDemo();
    await call("doors");
    const patch = (body: Record<string, unknown>) => patchRoute(Object.assign(ev({ params: { id: "c-access" }, body: { orgId: ORG, ...body } }), { context: {} }));
    // Replaced on another instance: the sealed secret changes, so the old entry is missed.
    const sizeBefore = mod.cache.listCacheSize();
    expect(sizeBefore).toBe(1);
    row("c-access").secret = seal({ again: "x" }, ORG).sealed;
    await call("doors");
    expect(counts.listDoors).toBe(2);
    // Replaced here: the route clears the entries (the demo takes no fields, so its credentials are `{}`).
    expect(mod.cache.listCacheSize()).toBe(2);
    await patch({ credentials: {} });
    expect(mod.cache.listCacheSize()).toBe(0);
  });

  it("pausing clears the entries, and a paused connection is never answered from the cache", async () => {
    const counts = countingDemo();
    await call("doors");
    expect(mod.cache.listCacheSize()).toBe(1);
    // Paused on another instance: this one's entry is still there, but the row says paused.
    row("c-access").status = "paused";
    await expect(call("doors")).rejects.toMatchObject({ statusCode: 409 });
    row("c-access").status = "active";
    await patchRoute(Object.assign(ev({ params: { id: "c-access" }, body: { orgId: ORG, status: "paused" } }), { context: {} }));
    expect(mod.cache.listCacheSize()).toBe(0);
    expect(counts.listDoors).toBe(1);
  });

  it("an add-on change that pauses the category clears its entries; so does deleting the connection", async () => {
    countingDemo();
    await call("doors");
    await mod.pauseConnections(ORG, ["access_control"]);
    expect(mod.cache.listCacheSize()).toBe(0);
    row("c-access").status = "active";
    await call("doors");
    expect(mod.cache.listCacheSize()).toBe(1);
    await deleteRoute(Object.assign(ev({ params: { id: "c-access" }, query: { orgId: ORG } }), { context: {} }));
    expect(mod.cache.listCacheSize()).toBe(0);
  });

  it("holds at most LIST_CACHE_MAX_ENTRIES, dropping the oldest", async () => {
    const { cachedList, LIST_CACHE_MAX_ENTRIES, listCacheSize } = mod.cache;
    const key = (i: number) => ({ orgId: ORG, connectionId: "c", secret: "s", kind: "events" as const, params: { cursor: String(i) } });
    for (let i = 0; i <= LIST_CACHE_MAX_ENTRIES; i++) await cachedList(key(i), async () => i);
    expect(listCacheSize()).toBe(LIST_CACHE_MAX_ENTRIES);
    let loaded = false;
    await cachedList(key(0), async () => ((loaded = true), 0));
    expect(loaded).toBe(true);
  });

  it("photos are never in the cache", async () => {
    await call("photo", {}, PHOTO_ID);
    expect(mod.cache.listCacheSize()).toBe(0);
  });
});

// ── Cameras (Build order 5) ─────────────────────────────────────────────────

describe("the camera routes", () => {
  const C: Record<string, Handler> = {};
  let verkadaAdapter: typeof import("#core/server/connections/verkada").verkadaAdapter;
  let resetVerkadaTokens: () => void;
  let demoCameraAdapter: typeof import("#core/server/connections/demo").demoCameraAdapter;
  const VERKADA_KEY = "test-verkada-key-not-real-2222";

  beforeAll(async () => {
    C.list = (await import("#core/server/api/org/security/cameras/index.get")).default as Handler;
    C.snapshot = (await import("#core/server/api/org/security/cameras/[id]/snapshot.get")).default as Handler;
    C.live = (await import("#core/server/api/org/security/cameras/[id]/live.get")).default as Handler;
    ({ verkadaAdapter, resetVerkadaTokens } = await import("#core/server/connections/verkada"));
    ({ demoCameraAdapter } = await import("#core/server/connections/demo"));
  });
  beforeEach(() => {
    state.db.hoa_organizations[0].active_addons = { connection_access: true, connection_cameras: true };
    resetVerkadaTokens();
  });

  async function cam(route: "list" | "snapshot" | "live", query: Record<string, unknown> = {}, id?: string) {
    const e = withEvent({ query: { orgId: ORG, ...query }, params: id ? { id } : {} });
    const body = await C[route]!(e);
    state.order.push("answer");
    return { body, headers: (e as any).__headers ?? {} };
  }
  const CAM_ROUTES = [() => cam("list"), () => cam("snapshot", {}, "cam-front"), () => cam("live", {}, "cam-front")] as const;

  /** The demo camera adapter, counted, with a live link (the real demo has none). */
  function countingCameras(overrides: Record<string, unknown> = {}) {
    const counts = { listCameras: 0, snapshot: 0, liveUrl: 0 };
    restore.push(
      mod.registerAdapter({
        provider: "demo",
        credentialFields: [],
        create: (category) => {
          if (category !== "cameras") return mod.demoAccessAdapter();
          const d = demoCameraAdapter();
          return {
            ...d,
            listCameras: (...a: []) => (counts.listCameras++, d.listCameras(...a)),
            snapshot: (id: string) => (counts.snapshot++, d.snapshot(id)),
            liveUrl: async (id: string) => (counts.liveUrl++, `https://command.verkada.com/cameras/${id}/live`),
            ...overrides,
          } as any;
        },
      })
    );
    return counts;
  }

  /** Verkada, registered with a stubbed fetch, as the community's camera connection. */
  function verkadaAnswering(route: (url: URL) => Response | undefined) {
    const calls: string[] = [];
    const fetchStub = (async (input: string | URL) => {
      calls.push(String(input));
      const url = new URL(String(input));
      if (url.pathname === "/token") return new Response(JSON.stringify({ token: "tok" }), { status: 200 });
      return route(url) ?? new Response("nope", { status: 404 });
    }) as typeof fetch;
    restore.push(
      mod.registerAdapter({
        provider: "verkada",
        credentialFields: [{ key: "apiKey", label: "API key", hint: true }],
        create: (_c, { credentials, signal }) => verkadaAdapter(credentials.apiKey!, { signal, fetch: fetchStub }),
      })
    );
    state.db.hoa_connections = state.db.hoa_connections.filter((c: any) => c.id !== "c-cams");
    state.db.hoa_connections.push(conn("c-verkada", ORG, { category: "cameras", provider: "verkada", label: "Verkada" }, { apiKey: VERKADA_KEY }));
    return calls;
  }

  it("members, board seats, outsiders and pending helpers get the same plain 404 from every camera route, nothing logged", async () => {
    countingCameras();
    const answers = new Set<string>();
    for (const who of ["member", "board", "outsider", "pendingHelper"] as const) {
      as(who);
      for (const r of CAM_ROUTES) {
        const e = await r().catch((x) => x);
        answers.add(JSON.stringify({ s: e.statusCode, m: e.statusMessage, d: e.data ?? null }));
      }
    }
    expect([...answers]).toEqual([JSON.stringify({ s: 404, m: "Not found", d: null })]);
    expect(views()).toEqual([]);
  });

  it("401 without a session", async () => {
    as("nobody");
    for (const r of CAM_ROUTES) await expect(r()).rejects.toMatchObject({ statusCode: 401 });
  });

  it("an admin and a security helper read every camera route", async () => {
    countingCameras();
    for (const who of ["admin", "helper"] as const) {
      as(who);
      for (const r of CAM_ROUTES) await expect(r()).resolves.toBeTruthy();
    }
  });

  it("module off: 404 module_off; without connection_cameras: 402 addon_required (connection_access is not enough); nothing logged", async () => {
    countingCameras();
    state.db.hoa_organizations[0].modules = { security: false };
    for (const r of CAM_ROUTES) await expect(r()).rejects.toMatchObject({ statusCode: 404, data: { reason: "module_off" } });
    state.db.hoa_organizations[0].modules = {};
    state.db.hoa_organizations[0].active_addons = { connection_access: true };
    for (const r of CAM_ROUTES) await expect(r()).rejects.toMatchObject({ statusCode: 402, data: { reason: "addon_required", addon: "connection_cameras" } });
    expect(views()).toEqual([]);
  });

  it("no camera connection: 404 no_connection; only a paused one: 409, nothing logged", async () => {
    const cams = state.db.hoa_connections.find((c: any) => c.id === "c-cams");
    state.db.hoa_connections = state.db.hoa_connections.filter((c: any) => c.id !== "c-cams");
    await expect(cam("list")).rejects.toMatchObject({ statusCode: 404, data: { reason: "no_connection" } });
    state.db.hoa_connections.push({ ...cams, status: "paused" });
    for (const r of CAM_ROUTES) await expect(r()).rejects.toMatchObject({ statusCode: 409, data: { reason: "connection_paused" } });
    expect(views()).toEqual([]);
  });

  it("each camera route writes exactly one view of its kind before answering", async () => {
    countingCameras();
    as("helper");
    const kinds: Array<["list" | "snapshot" | "live", string, string | null, string | undefined]> = [
      ["list", "camera_list", null, undefined],
      ["snapshot", "camera_snapshot", "cam-front", "cam-front"],
      ["live", "camera_live", "cam-front", "cam-front"],
    ];
    for (const [route, kind, subject, id] of kinds) {
      state.order = [];
      const before = views().length;
      await cam(route, {}, id);
      expect(views().length).toBe(before + 1);
      expect(views().at(-1)).toMatchObject({ organization: ORG, connection: "c-cams", user: "uS", kind, subject });
      expect(state.order).toEqual(["view", "answer"]);
    }
  });

  it("a failed log write fails every camera request: 503 view_not_logged", async () => {
    countingCameras();
    for (const r of CAM_ROUTES) {
      state.failWrite = { cmd: "create", collection: "hoa_connection_views" };
      await expect(r()).rejects.toMatchObject({ statusCode: 503, data: { reason: "view_not_logged" } });
    }
    expect(views()).toEqual([]);
  });

  it("the list: cameras, the connection and whether Live is offered; cached 30 s, a hit still logs", async () => {
    const counts = countingCameras();
    const { body } = await cam("list");
    expect(body.connection).toEqual({ id: "c-cams", label: "Lobby cameras", provider: "demo" });
    expect(body.live).toBe(false);
    expect(body.cameras.map((c: any) => c.id)).toEqual(["cam-front", "cam-garage", "cam-mail", "cam-roof"]);
    await cam("list");
    expect(counts.listCameras).toBe(1);
    expect(views()).toHaveLength(2);
    expect(JSON.stringify(body)).not.toContain("cs1.");
  });

  it("the snapshot: bytes, private, no-store, nosniff; never cached", async () => {
    const counts = countingCameras();
    const { body, headers } = await cam("snapshot", {}, "cam-front");
    expect(Buffer.isBuffer(body)).toBe(true);
    expect(headers).toMatchObject({ "Content-Type": "image/png", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    await cam("snapshot", {}, "cam-front");
    expect(counts.snapshot).toBe(2);
    expect(views()).toHaveLength(2);
  });

  it("an offline camera: 404 no_snapshot, nothing logged", async () => {
    countingCameras();
    await expect(cam("snapshot", {}, "cam-roof")).rejects.toMatchObject({ statusCode: 404, data: { reason: "no_snapshot" } });
    expect(views()).toEqual([]);
  });

  it("live: { url }, no-store; the demo has no player (404 no_live, nothing logged)", async () => {
    countingCameras();
    const { body, headers } = await cam("live", {}, "cam-front");
    expect(body).toEqual({ url: "https://command.verkada.com/cameras/cam-front/live" });
    expect(headers["Cache-Control"]).toBe("private, no-store");
    mod.cache.resetListCache();
    for (const r of restore.splice(0).reverse()) r();
    state.db.hoa_connection_views = [];
    await expect(cam("live", {}, "cam-front")).rejects.toMatchObject({ statusCode: 404, data: { reason: "no_live" } });
    expect(views()).toEqual([]);
  });

  it("an over-long camera id: 400, nothing logged", async () => {
    countingCameras();
    await expect(cam("snapshot", {}, "x".repeat(200))).rejects.toMatchObject({ statusCode: 400 });
    expect(views()).toEqual([]);
  });

  it("through Verkada: the list maps, Live is offered, the key never reaches the answer", async () => {
    const calls = verkadaAnswering((url) =>
      url.pathname === "/v2/cameras"
        ? new Response(JSON.stringify({ items: [{ camera_id: "abc-1", name: "Lobby", status: "Live" }], cursor: null }), { status: 200 })
        : undefined
    );
    const { body } = await cam("list");
    expect(body).toMatchObject({ live: true, connection: { id: "c-verkada", provider: "verkada" }, cameras: [{ id: "abc-1", name: "Lobby", online: true }] });
    expect(calls[0]).toBe("https://api.verkada.com/token");
    expect(JSON.stringify(body)).not.toContain(VERKADA_KEY);
    expect(views()).toEqual([expect.objectContaining({ kind: "camera_list", connection: "c-verkada" })]);
  });

  it("through Verkada: a 500 answers 502 provider_down with our sentence, never the body, nothing logged", async () => {
    verkadaAnswering(() => new Response("verkada internal detail", { status: 500 }));
    const e = await cam("snapshot", {}, "abc-1").catch((x) => x);
    expect(e).toMatchObject({ statusCode: 502, data: { reason: "provider_down" } });
    expect(e.statusMessage).toContain("Verkada");
    expect(e.statusMessage).not.toContain("internal detail");
    expect(views()).toEqual([]);
  });

  it("through Verkada: a 401 answers 502 provider_auth and sets the connection failing", async () => {
    verkadaAnswering(() => new Response("{}", { status: 401 }));
    await expect(cam("live", {}, "abc-1")).rejects.toMatchObject({ statusCode: 502, data: { reason: "provider_auth" } });
    expect(row("c-verkada").status).toBe("failing");
  });
});

// ── Units and members ───────────────────────────────────────────────────────

describe("units and members (docs/spec-connections.md, \"Units and members\")", () => {
  /** The community's side, for the demo adapter's people (core/server/connections/demo.ts). */
  function seedRoster() {
    const unit = (id: string, n: string, org = ORG) => ({ id, organization: org, unit_number: n, status: "active" });
    state.db.hoa_units = [
      unit("u101", "101"), unit("u102", "102"), unit("u103", "103"), unit("u104", "104"),
      unit("u201", "201"), unit("u202", "0202"), unit("u203", "203"), unit("u204", "204"), unit("u302", "302"),
      unit("uX", "PH1", OTHER), // another community's unit: never matched here
    ];
    const member = (id: string, email: string | null, first: string, last: string, status = "active", org = ORG, user: string | null = null) =>
      ({ id, organization: org, email, first_name: first, last_name: last, status, user });
    state.db.hoa_members ??= [];
    state.db.directus_users.push({ id: "u-sofia", email: "Sofia.Marchetti@harborviewlofts.demo", first_name: "Sofia", last_name: "M" });
    state.db.hoa_members.push(
      member("h-ava", "ava.bennett@harborviewlofts.demo", "Ava", "Bennett"),
      member("h-daniel", "DANIEL.okafor@harborviewlofts.demo", "Dan", "Okafor"),
      member("h-priya", "priya.nair@harborviewlofts.demo", "Priya", "Nair", "inactive"),
      member("h-marcus", "marcus.reyes@harborviewlofts.demo", "Marcus", "Reyes"),
      // Matched by the user's email: the member row has none.
      member("h-sofia", null, "Sofia", "Marchetti", "active", ORG, "u-sofia"),
      // Riley's email, but in another community: never matched here.
      member("h-riley-elsewhere", "riley.moved@example.com", "Riley", "Moved", "active", OTHER)
    );
    const home = (m: string, u: string, end_date: string | null = null) => ({ id: `${m}-${u}`, member_id: m, unit_id: u, end_date, status: "published" });
    state.db.hoa_member_units = [home("h-ava", "u101"), home("h-daniel", "u101"), home("h-priya", "u201"), home("h-marcus", "u102"), home("h-marcus", "u103", "2020-01-01"), home("h-sofia", "u202")];
  }
  const byId = (people: any[]) => Object.fromEntries(people.map((p) => [p.id, p]));

  it("an admin sees each person's unit, the member matched by email, and the flags", async () => {
    seedRoster();
    const { body } = await call("people");
    const p = byId(body.people);
    expect(p["p-01"].link).toEqual({ unit: { id: "u101", number: "101" }, member: { id: "h-ava", name: "Ava Bennett", status: "active", units: ["101"] }, matchedBy: "email", flags: [] });
    // Case ignored; a different first name is still the member.
    expect(p["p-02"].link).toMatchObject({ member: { id: "h-daniel", name: "Dan Okafor" }, flags: [] });
    expect(p["p-03"].link).toMatchObject({ unit: { id: "u201" }, member: { status: "inactive" }, flags: ["member_inactive"] });
    // Marcus's home in 103 ended: the door system's 103 is not his unit any more.
    expect(p["p-04"].link).toMatchObject({ unit: { id: "u103", number: "103" }, member: { id: "h-marcus", units: ["102"] }, flags: ["unit_differs"] });
    // Leading zeros ignored ("0202"), and the member found by the user's email.
    expect(p["p-05"].link).toMatchObject({ unit: { id: "u202", number: "0202" }, member: { id: "h-sofia" }, matchedBy: "email", flags: [] });
    // Riley: a unit here, an email no member here has (the other community's member does not count).
    expect(p["p-09"].link).toEqual({ unit: { id: "u302", number: "302" }, member: null, matchedBy: "unit", flags: ["no_member"] });
    // Suspended in the door system: nothing to flag.
    expect(p["p-10"].link.flags).toEqual([]);
    // No email, no unit: unmatched, unflagged.
    expect(p["p-11"].link).toEqual({ unit: null, member: null, matchedBy: null, flags: [] });
    // A unit HOA Connect does not have (another community's PH1 does not count).
    expect(p["p-12"].link).toEqual({ unit: { id: null, number: "PH1" }, member: null, matchedBy: null, flags: ["unknown_unit"] });
  });

  it("a security helper sees units and flags, never the member", async () => {
    seedRoster();
    as("helper");
    const { body } = await call("people");
    for (const person of body.people) expect(person.link.member).toBeNull();
    const p = byId(body.people);
    expect(p["p-03"].link).toEqual({ unit: { id: "u201", number: "201" }, member: null, matchedBy: "email", flags: ["member_inactive"] });
    expect(JSON.stringify(body)).not.toMatch(/h-ava|Dan Okafor|"status":"inactive"/);
  });

  it("members and board seats still get a plain 404, with no roster in it", async () => {
    seedRoster();
    for (const who of ["member", "board"] as const) {
      as(who);
      const e = await call("people").catch((x) => x);
      expect(e).toMatchObject({ statusCode: 404 });
      expect(JSON.stringify({ m: e.statusMessage, d: e.data })).not.toMatch(/harborview|u101|h-ava/);
    }
  });

  it("the roster rides in the one batch with the role context", async () => {
    seedRoster();
    await call("people");
    // One read; the writes are the view row and last_ok_at.
    expect(state.requests.filter((r: string) => !/^(create|update):/.test(r))).toEqual(["batch+context"]);
  });

  it("events carry the unit of the person who came in; nobody, no unit", async () => {
    seedRoster();
    const { body } = await call("events", { perPage: "60" });
    for (const e of body.events) {
      if (!e.person) expect(e.unit).toBeNull();
      else if (e.person.id === "p-01") expect(e.unit).toEqual({ id: "u101", number: "101" });
      else if (e.person.id === "p-11") expect(e.unit).toBeNull();
      else if (e.person.id === "p-12") expect(e.unit).toEqual({ id: null, number: "PH1" });
    }
    expect(body.events.some((e: any) => e.unit?.id)).toBe(true);
  });

  it("the person → unit map is read once through the list cache, and not for a page with nobody on it", async () => {
    seedRoster();
    const units = { n: 0 };
    countingDemo({ personUnits: async () => (units.n++, { "p-01": "101" }) });
    await call("events", { perPage: "60" });
    await call("events", { perPage: "60", door: "door-front" });
    expect(units.n).toBe(1);
    mod.cache.resetListCache();
    countingDemo({
      personUnits: async () => (units.n++, {}),
      listEvents: async () => ({ events: [{ id: "z", at: "2026-12-01T00:00:00Z", door: "A", doorId: "d1", person: null, method: "motion", result: "motion", hasPhoto: true }], next: null }),
    });
    await call("events");
    expect(units.n).toBe(1);
  });
});
