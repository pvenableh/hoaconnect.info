/**
 * The app-prefs routes write a field on `directus_users` with the ADMIN token,
 * so the route is the whole fence. What these pin:
 *
 *   · the row written and read is the session's user — never an id from the
 *     body or the query, which a caller controls;
 *   · the body is reduced to the tint and dock-names keys before the write, so a request
 *     carrying `role`, `email` or a second `app_prefs` cannot reach the row;
 *   · a change merges into what is stored instead of replacing it;
 *   · no session is a 401, and an unprovisioned field degrades instead of
 *     failing the page.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { mergeAppPrefs, sanitizeAppPrefs } from "#core/shared/nav/app-prefs";

vi.mock("@directus/sdk", () => ({
  readUser: (id: string, query: unknown) => ({ op: "readUser", id, query }),
  updateUser: (id: string, data: unknown) => ({ op: "updateUser", id, data }),
}));

const ME = "user-me";
const SOMEONE_ELSE = "user-other";

type Op = { op: string; id: string; query?: unknown; data?: any };
let ops: Op[];
let stored: unknown;
let fieldExists: boolean;
let session: { user?: { id: string } } | null;
let body: unknown;
let storedLanguage: string | null;

beforeEach(() => {
  ops = [];
  stored = { tint: { on: true, swatch: "teal" } };
  fieldExists = true;
  session = { user: { id: ME } };
  body = {};
  storedLanguage = null;
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getUserSession", async () => session);
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: Op) => {
      ops.push(op);
      if (!fieldExists) throw new Error('You don\'t have permission to access field "app_prefs"');
      if (op.op === "readUser") return { app_prefs: stored, language: storedLanguage };
      return {};
    },
  }));
});

const loadGet = async () => (await import("#core/server/api/user/app-prefs.get")).default as any;
const loadPatch = async () => (await import("#core/server/api/user/app-prefs.patch")).default as any;

describe("sanitizeAppPrefs / mergeAppPrefs", () => {
  it.each([
    ["keeps the tint keys with valid values", { tint: { on: true, swatch: "rose", extra: 1 }, role: "admin" }, { tint: { on: true, swatch: "rose" } }],
    ["drops an unknown swatch and a non-boolean switch", { tint: { on: "yes", swatch: "neon" } }, {}],
    ["keeps the community swatch when it is sent (a write may choose it)", { tint: { swatch: "community" } }, { tint: { swatch: "community" } }],
    ["drops the old dock keys entirely", { dock: { palette: "vivid", position: "top", labels: true, glass: false } }, {}],
    ["drops the dock beside a tint", { dock: { palette: "aurora" }, tint: { swatch: "blue" } }, { tint: { swatch: "blue" } }],
    ["is empty for null", null, {}],
    ["is empty for a string", "x", {}],
    ["is empty for an array", [{ tint: { on: true } }], {}],
    ["keeps the dock's names switch", { dock: { names: true } }, { dock: { names: true } }],
    ["keeps names off when it is sent (a write may choose it, to clear the key)", { dock: { names: false } }, { dock: { names: false } }],
    ["drops a non-boolean names", { dock: { names: "yes" } }, {}],
    ["keeps names beside a tint and drops the old dock keys around it", { tint: { swatch: "teal" }, dock: { names: true, palette: "aurora", labels: true } }, { tint: { swatch: "teal" }, dock: { names: true } }],
    ["does not read the old labels switch as names", { dock: { labels: true } }, {}],
    ["keeps the attention line's open state per surface", { attention: { home: false, hubs: true, other: true } }, { attention: { home: false, hubs: true } }],
    ["drops a non-boolean attention value", { attention: { home: "no" } }, {}],
  ])("sanitize %s", (_name, input, out) => {
    expect(sanitizeAppPrefs(input)).toEqual(out);
  });

  it.each([
    ["merges key by key", { tint: { on: true, swatch: "teal" } }, { tint: { swatch: "rose" } }, { tint: { on: true, swatch: "rose" } }],
    ["never stores Tint off: it is the default", { tint: { on: true, swatch: "teal" } }, { tint: { on: false } }, { tint: { swatch: "teal" } }],
    ["never stores the community swatch: it is the default", { tint: { swatch: "teal" } }, { tint: { swatch: "community" } }, {}],
    ["drops the old dock keys from what was stored", { dock: { palette: "aurora", labels: true } }, { tint: { swatch: "violet" } }, { tint: { swatch: "violet" } }],
    ["keeps a swatch when Tint is turned on", { tint: { swatch: "slate" } }, { tint: { on: true } }, { tint: { on: true, swatch: "slate" } }],
    ["stores names off: the only dock value ever written", {}, { dock: { names: false } }, { dock: { names: false } }],
    ["never stores names on: it is the default", { dock: { names: false }, tint: { swatch: "rose" } }, { dock: { names: true } }, { tint: { swatch: "rose" } }],
    ["a tint change keeps names", { dock: { names: false } }, { tint: { swatch: "blue" } }, { tint: { swatch: "blue" }, dock: { names: false } }],
    ["a names change keeps the tint", { tint: { on: true } }, { dock: { names: false } }, { tint: { on: true }, dock: { names: false } }],
    ["never stores the dashboard open or the hubs shut: the defaults", {}, { attention: { home: true, hubs: false } }, {}],
    ["stores the dashboard shut and the hubs open", { dock: { names: false } }, { attention: { home: false, hubs: true } }, { dock: { names: false }, attention: { home: false, hubs: true } }],
    ["choosing the default again clears that surface only", { attention: { home: false, hubs: true } }, { attention: { hubs: false } }, { attention: { home: false } }],
  ])("merge %s", (_name, base, patch, out) => {
    expect(mergeAppPrefs(base, patch)).toEqual(out);
  });
});

describe("GET /api/user/app-prefs", () => {
  it("401s without a session", async () => {
    session = null;
    const handler = await loadGet();
    await expect(handler({})).rejects.toMatchObject({ statusCode: 401 });
    expect(ops).toEqual([]);
  });

  it("reads the session's user and nobody else, whatever the query says", async () => {
    const handler = await loadGet();
    const res = await handler({ query: { userId: SOMEONE_ELSE } });
    expect(ops.map((o) => o.id)).toEqual([ME]);
    expect(res).toEqual({ available: true, prefs: { tint: { on: true, swatch: "teal" } }, language: null });
  });

  it("sanitizes what it returns", async () => {
    stored = { tint: { swatch: "rose", junk: "<script>" }, dock: { palette: "aurora" }, other: 1 };
    const res = await (await loadGet())({});
    expect(res.prefs).toEqual({ tint: { swatch: "rose" } });
  });

  it("degrades, not fails, when the field is not provisioned", async () => {
    fieldExists = false;
    const res = await (await loadGet())({});
    expect(res).toEqual({ available: false, prefs: {}, language: null });
  });
});

describe("PATCH /api/user/app-prefs", () => {
  it("401s without a session and writes nothing", async () => {
    session = null;
    body = { tint: { on: true } };
    await expect((await loadPatch())({})).rejects.toMatchObject({ statusCode: 401 });
    expect(ops).toEqual([]);
  });

  it("writes the session's user only — an id in the body is ignored", async () => {
    body = { id: SOMEONE_ELSE, user: SOMEONE_ELSE, userId: SOMEONE_ELSE, tint: { swatch: "blue" } };
    await (await loadPatch())({});
    const writes = ops.filter((o) => o.op === "updateUser");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.id).toBe(ME);
  });

  it("never writes a field other than app_prefs, nor a key outside the tint", async () => {
    body = { role: "admin-role", email: "x@y.z", app_prefs: { tint: { swatch: "slate" } }, dock: { position: "top" }, tint: { swatch: "violet", evil: true } };
    await (await loadPatch())({});
    const write = ops.find((o) => o.op === "updateUser")!;
    expect(Object.keys(write.data)).toEqual(["app_prefs"]);
    expect(write.data.app_prefs).toEqual({ tint: { on: true, swatch: "violet" } });
  });

  it("writes the dock's names switch, and nothing else of the dock", async () => {
    body = { dock: { names: false, position: "top" } };
    await (await loadPatch())({});
    expect(ops.find((o) => o.op === "updateUser")!.data.app_prefs).toEqual({ tint: { on: true, swatch: "teal" }, dock: { names: false } });
  });

  it("rewrites a row that still holds the old dock keys without them", async () => {
    stored = { dock: { palette: "aurora", position: "top", labels: true, glass: false } };
    body = { tint: { on: true } };
    await (await loadPatch())({});
    expect(ops.find((o) => o.op === "updateUser")!.data.app_prefs).toEqual({ tint: { on: true } });
  });

  it("400s on a body with nothing it may write (the old dock keys included)", async () => {
    body = { role: "admin-role", dock: { palette: "fresh", labels: true } };
    await expect((await loadPatch())({})).rejects.toMatchObject({ statusCode: 400 });
    expect(ops.filter((o) => o.op === "updateUser")).toEqual([]);
  });

  it("503s, without writing, when the field is not provisioned", async () => {
    fieldExists = false;
    body = { tint: { on: true } };
    await expect((await loadPatch())({})).rejects.toMatchObject({ statusCode: 503 });
    expect(ops.filter((o) => o.op === "updateUser")).toEqual([]);
  });
});

describe("home layout (plan-home-hybrid (d))", () => {
  const ORG = "org-mine";
  const FOREIGN = "org-foreign";
  // The caller is an owner on the board in ORG and holds nothing in FOREIGN.
  beforeEach(() => {
    vi.stubGlobal("getRoleContextWith", async (_e: unknown, orgId: string) => ({
      allowed: orgId === ORG,
      rows: {},
      context: {
        orgId,
        residency: orgId === ORG ? "owner" : "none",
        hats: { admin: false, manager: false, board: orgId === ORG },
        helps: [],
      },
    }));
  });

  it("writes one community's tiles, stamped with the hats and the time, unknown keys dropped", async () => {
    stored = { home: { orgs: { "org-other": { tiles: ["balance"], roles: ["owner"], at: "2026-01-01T00:00:00.000Z" } } } };
    body = { home: { orgId: ORG, tiles: ["balance", "nope", "past-due", "balance", "tasks-done"], roles: ["admin"] } };
    await (await loadPatch())({});
    const written = ops.find((o) => o.op === "updateUser")!.data.app_prefs;
    expect(written.home.orgs[ORG].tiles).toEqual(["balance", "past-due"]);
    expect(written.home.orgs[ORG].roles).toEqual(["board", "owner"]);
    expect(Date.parse(written.home.orgs[ORG].at)).toBeGreaterThan(0);
    // Only that community's entry is replaced.
    expect(written.home.orgs["org-other"].tiles).toEqual(["balance"]);
  });

  it("refuses a community the caller is not in, and writes nothing", async () => {
    body = { home: { orgId: FOREIGN, tiles: ["balance"] } };
    await expect((await loadPatch())({})).rejects.toMatchObject({ statusCode: 403 });
    expect(ops.filter((o) => o.op === "updateUser")).toEqual([]);
  });

  it("a body cannot write home.orgs directly", async () => {
    body = { home: { orgs: { [FOREIGN]: { tiles: ["balance"], roles: ["admin"], at: "2026-12-01T00:00:00Z" } } } };
    await expect((await loadPatch())({})).rejects.toMatchObject({ statusCode: 400 });
  });

  it("records the one-time hint", async () => {
    body = { home: { hinted: true } };
    await (await loadPatch())({});
    expect(ops.find((o) => o.op === "updateUser")!.data.app_prefs.home).toEqual({ hinted: true });
  });

  it("records the backdrop choice, and a later choice of waves replaces it", async () => {
    stored = { home: { hinted: true } };
    body = { home: { ambient: "off" } };
    await (await loadPatch())({});
    expect(ops.find((o) => o.op === "updateUser")!.data.app_prefs.home).toEqual({ hinted: true, ambient: "off" });
    ops = [];
    stored = { home: { hinted: true, ambient: "off" } };
    body = { home: { ambient: "waves" } };
    await (await loadPatch())({});
    expect(ops.find((o) => o.op === "updateUser")!.data.app_prefs.home).toEqual({ hinted: true, ambient: "waves" });
  });

  it("ignores an unknown backdrop", async () => {
    body = { home: { ambient: "sparkles" } };
    await expect((await loadPatch())({})).rejects.toMatchObject({ statusCode: 400 });
  });

  it("sanitize keeps at most 50 communities, the newest", async () => {
    const orgs: Record<string, unknown> = {};
    for (let i = 0; i < 55; i++) orgs[`o${i}`] = { tiles: ["balance"], roles: ["owner"], at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString() };
    const out = sanitizeAppPrefs({ home: { orgs } });
    const ids = Object.keys(out.home!.orgs!);
    expect(ids).toHaveLength(50);
    expect(ids).not.toContain("o0");
    expect(ids).toContain("o54");
  });

  it("merge keeps the hint once set and drops unknown tiles from storage on read", () => {
    const merged = mergeAppPrefs({ home: { hinted: true } }, { home: { orgs: { a: { tiles: ["balance", "x"], roles: ["owner", "wizard"], at: "2026-12-01T00:00:00Z" } } } });
    expect(merged.home).toEqual({ hinted: true, orgs: { a: { tiles: ["balance"], roles: ["owner"], at: "2026-12-01T00:00:00Z" } } });
  });
});

describe("language and time zone (the account page's sheet)", () => {
  it("GET returns the zone from app_prefs and the language from directus_users.language, as the app's code", async () => {
    stored = { timeZone: "America/Chicago", tint: { swatch: "rose" } };
    storedLanguage = "es-ES";
    const res = await (await loadGet())({});
    expect(ops[0]!.query).toEqual({ fields: ["app_prefs", "language"] });
    expect(res).toEqual({ available: true, prefs: { tint: { swatch: "rose" }, timeZone: "America/Chicago" }, language: "es" });
  });

  it("GET drops a zone that is not a real IANA zone, and a language outside the four", async () => {
    stored = { timeZone: "Mars/Olympus" };
    storedLanguage = "ja-JP";
    const res = await (await loadGet())({});
    expect(res).toEqual({ available: true, prefs: {}, language: null });
  });

  it("PATCH merges the zone into app_prefs without clobbering the home layout or the tint", async () => {
    const layout = { tiles: ["balance"], roles: ["owner"], at: "2026-12-01T00:00:00.000Z" };
    stored = { tint: { on: true }, home: { hinted: true, ambient: "orbs", orgs: { "org-a": layout } } };
    body = { timeZone: "Europe/Paris" };
    const res = await (await loadPatch())({});
    const write = ops.find((o) => o.op === "updateUser")!;
    expect(write.id).toBe(ME);
    expect(Object.keys(write.data)).toEqual(["app_prefs"]);
    expect(write.data.app_prefs).toEqual({ tint: { on: true }, home: { hinted: true, ambient: "orbs", orgs: { "org-a": layout } }, timeZone: "Europe/Paris" });
    expect(res.prefs.timeZone).toBe("Europe/Paris");
  });

  it("PATCH writes the language to directus_users.language in Directus's code, in the same update", async () => {
    body = { language: "fr", timeZone: "Asia/Tokyo" };
    const res = await (await loadPatch())({});
    const writes = ops.filter((o) => o.op === "updateUser");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.data).toEqual({ app_prefs: { tint: { on: true, swatch: "teal" }, timeZone: "Asia/Tokyo" }, language: "fr-FR" });
    expect(res.language).toBe("fr");
  });

  it("a language alone is enough to write, and the prefs are kept as stored", async () => {
    body = { language: "de" };
    await (await loadPatch())({});
    expect(ops.find((o) => o.op === "updateUser")!.data).toEqual({ app_prefs: { tint: { on: true, swatch: "teal" } }, language: "de-DE" });
  });

  it("a null zone clears it: the community's zone again", async () => {
    stored = { timeZone: "America/Denver", dock: { names: false } };
    body = { timeZone: null };
    await (await loadPatch())({});
    expect(ops.find((o) => o.op === "updateUser")!.data.app_prefs).toEqual({ dock: { names: false } });
  });

  it("drops an unknown language and a bad zone; with nothing else, 400 and no write", async () => {
    body = { language: "klingon", timeZone: "Nowhere/Land" };
    await expect((await loadPatch())({})).rejects.toMatchObject({ statusCode: 400 });
    expect(ops.filter((o) => o.op === "updateUser")).toEqual([]);
  });

  it("merge keeps the zone when another key changes, and a later zone replaces it", () => {
    expect(mergeAppPrefs({ timeZone: "Asia/Tokyo" }, { tint: { swatch: "rose" } })).toEqual({ tint: { swatch: "rose" }, timeZone: "Asia/Tokyo" });
    expect(mergeAppPrefs({ timeZone: "Asia/Tokyo" }, { timeZone: "Europe/London" })).toEqual({ timeZone: "Europe/London" });
  });
});

describe("how the assistant talks (assistant.warmth, assistant.depth)", () => {
  const patch = async (b: unknown) => {
    body = b;
    return (await loadPatch())({});
  };
  const written = () => ops.filter((o) => o.op === "updateUser").map((o) => o.data.app_prefs);

  it("stores a valid choice and leaves the other keys as they were", async () => {
    stored = { tint: { on: true, swatch: "teal" }, timeZone: "America/Chicago", home: { hinted: true } };
    await patch({ assistant: { warmth: "warm", depth: "short" } });
    expect(written()[0]).toEqual({
      tint: { on: true, swatch: "teal" },
      timeZone: "America/Chicago",
      home: { hinted: true },
      assistant: { warmth: "warm", depth: "short" },
    });
  });

  it("drops a value it does not know, and a body of only such values is refused", async () => {
    await expect(patch({ assistant: { warmth: "shouting", depth: "huge", extra: 1 } })).rejects.toMatchObject({ statusCode: 400 });
    expect(written()).toEqual([]);
    await patch({ assistant: { warmth: "direct", depth: "huge", extra: 1 } });
    expect(written()[0].assistant).toEqual({ warmth: "direct" });
  });

  it("does not let another person's prefs or a stored key be written through it", async () => {
    await patch({ assistant: { warmth: "warm" }, id: SOMEONE_ELSE, role: "admin", app_prefs: { assistant: { warmth: "direct" } } });
    expect(ops.filter((o) => o.op === "updateUser").every((o) => o.id === ME)).toBe(true);
    expect(Object.keys(ops.find((o) => o.op === "updateUser")!.data)).toEqual(["app_prefs"]);
  });

  it("choosing a default again stores nothing for it", async () => {
    stored = { assistant: { warmth: "warm", depth: "short" } };
    await patch({ assistant: { warmth: "plain" } });
    expect(written()[0]).toEqual({ assistant: { depth: "short" } });
  });

  it("two saves that overlap each keep the other's key", async () => {
    // A Directus whose read and write each take a turn, so an unguarded
    // read-merge-write would let both read the same row.
    let row: unknown = { tint: { on: true } };
    const tick = () => new Promise((r) => setTimeout(r, 5));
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async (op: Op) => {
        await tick();
        if (op.op === "readUser") return { app_prefs: structuredClone(row), language: null };
        await tick();
        row = structuredClone(op.data.app_prefs);
        return {};
      },
    }));
    vi.stubGlobal("readBody", async (e: any) => e.__body);
    const handler = await loadPatch();
    await Promise.all([
      handler({ __body: { assistant: { warmth: "warm" } } }),
      handler({ __body: { assistant: { depth: "short" } } }),
      handler({ __body: { timeZone: "America/Denver" } }),
      handler({ __body: { dock: { names: false } } }),
    ]);
    const final = row as any;
    expect(final.tint).toEqual({ on: true });
    expect(final.timeZone).toBe("America/Denver");
    expect(final.dock).toEqual({ names: false });
    expect(final.assistant).toEqual({ warmth: "warm", depth: "short" });
  });
});

describe("dismissed hints", () => {
  it("adds one and never drops another, leaving other keys alone", () => {
    const stored = { adapt: false, guides: { off: ["zelle-qr"] } };
    expect(mergeAppPrefs(stored, { guides: { off: ["fee-payer"] } })).toEqual({ adapt: false, guides: { off: ["zelle-qr", "fee-payer"] } });
    expect(mergeAppPrefs(stored, { dock: { names: false } }).guides).toEqual({ off: ["zelle-qr"] });
  });

  it("drops unknown ids and repeats", () => {
    expect(sanitizeAppPrefs({ guides: { off: ["zelle-qr", "zelle-qr", "retired", 4] } }).guides).toEqual({ off: ["zelle-qr"] });
    expect(sanitizeAppPrefs({ guides: { off: ["retired"] } }).guides).toBeUndefined();
  });

  it("starts over on a reset, which is never stored", () => {
    expect(mergeAppPrefs({ guides: { off: ["zelle-qr"] } }, { guides: { reset: true } })).toEqual({});
  });

  it("keeps no more than a hundred", () => {
    const off = sanitizeAppPrefs({ guides: { off: Array.from({ length: 300 }, () => "zelle-qr") } }).guides?.off;
    expect(off!.length).toBeLessThanOrEqual(100);
  });
});
