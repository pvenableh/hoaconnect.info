/**
 * The Connections admin routes (docs/spec-connections.md, "Routes", "Who sees
 * what", "Paid add-on and the server check"): no route answers `secret`;
 * create seals and sets the author in a second write; one connection per
 * community, provider and category; replace; pause and resume; test (with
 * its outcome written, 401 → failing); delete; the audit's filters, paging
 * and CSV; 402 without the add-on; members get 404 for everything and a
 * `security` helper 403; the add-on toggle pauses its category. Also the one
 * adapter-call helper (withConnection): timeouts, key errors, unreadable
 * credentials.
 *
 * Against an in-memory community (ideas-db's small Directus). Every adapter
 * is the demo one; a provider with a credential field is the demo adapter
 * registered under that provider for the test.
 */
import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RELATIONS, readSpec, stubIdeaGlobals, ev } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

const toggles: Array<{ orgId: string; addon: string; enabled: boolean }> = [];
vi.mock("#core/server/utils/addon-toggle", () => ({
  toggleAddon: async (orgId: string, addon: string, enabled: boolean) => {
    toggles.push({ orgId, addon, enabled });
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId)!;
    const before = { ...(org.active_addons ?? {}) };
    const after = { ...before };
    if (enabled) after[addon] = true;
    else delete after[addon];
    org.active_addons = after;
    return { addon, enabled, before, after };
  },
}));

const ORG = "org-1";
const OTHER = "org-2";
const TOKEN_USER = "app-token-user";
const KEY = randomBytes(32).toString("base64");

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
  pendingAdmin: { userId: "uP", memberId: "mP", first_name: "Pat", last_name: "Pending", status: "pending", admin: true },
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

function db(): Record<string, any[]> {
  const people = Object.values(WHO as Record<string, Who>).filter((w) => w.userId);
  const conn = (id: string, org: string, extra: Record<string, unknown>) => {
    const s = seal({}, org);
    return {
      id, organization: org, category: "access_control", provider: "demo", label: "Front entrance", status: "active",
      secret: s.sealed, key_version: s.keyVersion, secret_hint: null, settings: null, last_ok_at: null, last_error: null,
      user_created: "uA", date_created: "2026-11-01T00:00:00.000Z", date_updated: "2026-11-01T00:00:00.000Z", ...extra,
    };
  };
  const view = (id: string, at: string, user: string | null, kind: string, extra: Record<string, unknown> = {}) => ({
    id, organization: ORG, connection: "c-access", user, kind, subject: null, date_created: at, ...extra,
  });
  return {
    directus_users: people.map((w) => ({ id: w.userId, first_name: w.first_name ?? null, last_name: w.last_name ?? null })),
    hoa_organizations: [
      { id: ORG, slug: "oak", active_addons: { connection_access: true }, modules: {}, is_demo: false },
      { id: OTHER, slug: "elm", active_addons: { connection_access: true, connection_cameras: true }, modules: {}, is_demo: false },
    ],
    hoa_connections: [
      conn("c-access", ORG, {}),
      conn("c-cams", ORG, { category: "cameras", label: "Lobby cameras", status: "paused" }),
      conn("c-foreign", OTHER, { label: "Their gate" }),
    ],
    hoa_connection_views: [
      view("v1", "2026-11-01T10:00:00.000Z", "uA", "event_list"),
      view("v2", "2026-11-02T10:00:00.000Z", "uS", "event_photo", { subject: "=HYPERLINK(\"x\")" }),
      view("v3", "2026-11-03T10:00:00.000Z", "uS", "event_list"),
      view("v4", "2026-11-04T10:00:00.000Z", null, "door_list", { connection: null }),
      { id: "v-foreign", organization: OTHER, connection: "c-foreign", user: "uX", kind: "event_list", subject: "theirs", date_created: "2026-11-05T10:00:00.000Z" },
    ],
  };
}

type Handler = (e: any) => Promise<any>;
const h: Record<string, Handler> = {};
let mod: {
  registerAdapter: typeof import("#core/server/connections").registerAdapter;
  withConnection: typeof import("#core/server/connections/call").withConnection;
  ProviderHttpError: typeof import("#core/server/connections/call").ProviderHttpError;
  demoAccessAdapter: typeof import("#core/server/connections/demo").demoAccessAdapter;
  openCredentials: typeof import("#core/server/utils/connection-secrets").openCredentials;
  connectionKeysFrom: typeof import("#core/server/utils/connection-secrets").connectionKeysFrom;
};
let runtime: Record<string, unknown>;

beforeAll(async () => {
  stubIdeaGlobals(state);
  runtime = { connectionsSecretKey: KEY, public: {} };
  vi.stubGlobal("useRuntimeConfig", () => runtime);
  vi.stubGlobal("setResponseHeader", (e: any, name: string, value: string) => ((e.__headers ??= {})[name] = value));
  vi.stubGlobal("getRoleContextWith", async (_e: any, orgId: string, specs: Record<string, any>) => {
    state.requests.push("batch+context");
    // The fixture's reader has no offset: page here, as Directus would.
    const read = (spec: any) =>
      spec.offset ? readSpec(state.db, { ...spec, limit: -1 }).slice(spec.offset, spec.offset + (spec.limit > 0 ? spec.limit : Infinity)) : readSpec(state.db, spec);
    const rows = Object.fromEntries(Object.entries(specs).map(([k, spec]) => [k, read(spec)]));
    const context = contextOf(state.who, orgId);
    return { context, allowed: context.active, rows };
  });
  // Directus's `user-created` special on a create made with the app's token.
  const base = (globalThis as any).getTypedDirectus as () => { request: (cmd: any) => Promise<any> };
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (cmd: any) => {
      if (state.failWrite && (cmd.cmd === state.failWrite.cmd) && cmd.collection === state.failWrite.collection) {
        state.failWrite = null;
        throw new Error("write failed");
      }
      if (cmd?.cmd === "create" && cmd.collection === "hoa_connections") {
        return base().request({ ...cmd, data: { ...cmd.data, user_created: TOKEN_USER, date_created: new Date().toISOString() } });
      }
      return base().request(cmd);
    },
  }));

  const secrets = await import("#core/server/utils/connection-secrets");
  seal = (creds, orgId) => secrets.sealCredentials(creds, orgId, secrets.connectionKeysFrom(KEY));
  mod = {
    registerAdapter: (await import("#core/server/connections")).registerAdapter,
    withConnection: (await import("#core/server/connections/call")).withConnection,
    ProviderHttpError: (await import("#core/server/connections/call")).ProviderHttpError,
    demoAccessAdapter: (await import("#core/server/connections/demo")).demoAccessAdapter,
    openCredentials: secrets.openCredentials,
    connectionKeysFrom: secrets.connectionKeysFrom,
  };
  h.list = (await import("#core/server/api/org/connections/index.get")).default as Handler;
  h.create = (await import("#core/server/api/org/connections/index.post")).default as Handler;
  h.patch = (await import("#core/server/api/org/connections/[id].patch")).default as Handler;
  h.remove = (await import("#core/server/api/org/connections/[id].delete")).default as Handler;
  h.test = (await import("#core/server/api/org/connections/[id]/test.post")).default as Handler;
  h.audit = (await import("#core/server/api/org/connections/audit.get")).default as Handler;
  h.addon = (await import("#core/server/api/org/connections/addon.post")).default as Handler;
});

let restore: Array<() => void> = [];
beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  state.requests = [];
  state.failWrite = null;
  runtime.connectionsSecretKey = KEY;
  toggles.length = 0;
});
afterEach(() => {
  for (const r of restore.reverse()) r();
  restore = [];
});

const withEvent = (o: { params?: any; query?: any; body?: any }) => Object.assign(ev(o), { context: {} });
const list = (query: Record<string, unknown> = { orgId: ORG }) => h.list!(withEvent({ query }));
const create = (body: Record<string, unknown>) => h.create!(withEvent({ body: { orgId: ORG, ...body } }));
const patch = (id: string, body: Record<string, unknown>) => h.patch!(withEvent({ params: { id }, body: { orgId: ORG, ...body } }));
const remove = (id: string) => h.remove!(withEvent({ params: { id }, query: { orgId: ORG } }));
const test = (id: string) => h.test!(withEvent({ params: { id }, body: { orgId: ORG } }));
const audit = (query: Record<string, unknown> = {}) => {
  const e = withEvent({ query: { orgId: ORG, ...query } });
  return h.audit!(e).then((body) => ({ body, headers: (e as any).__headers ?? {} }));
};
const addon = (body: Record<string, unknown>) => h.addon!(withEvent({ body: { orgId: ORG, ...body } }));
const row = (id: string) => state.db.hoa_connections.find((c: any) => c.id === id);
const keys = () => mod.connectionKeysFrom(KEY);

/** The demo adapter registered under swiftlane, with a token field (the hint's). */
function tokenProvider(overrides: Partial<ReturnType<typeof mod.demoAccessAdapter>> = {}) {
  restore.push(
    mod.registerAdapter({
      provider: "swiftlane",
      credentialFields: [{ key: "token", label: "API token", hint: true }],
      create: () => ({ ...mod.demoAccessAdapter(), provider: "swiftlane", ...overrides }) as any,
    })
  );
}

/** The demo adapter, with `test` replaced. */
function demoWith(testImpl: () => Promise<any>) {
  restore.push(
    mod.registerAdapter({ provider: "demo", credentialFields: [], create: () => ({ ...mod.demoAccessAdapter(), test: testImpl }) as any })
  );
}

/** Plaid's adapter replaced by one that counts `removeItem` (and can fail it); returns the call log. */
function plaidWith(removeItem: () => Promise<void> = async () => {}) {
  const calls: string[] = [];
  restore.push(
    mod.registerAdapter({
      provider: "plaid",
      credentialFields: [],
      addable: false,
      create: () =>
        ({
          provider: "plaid", category: "bank_feed", test: async () => ({ ok: true }), listAccounts: async () => [],
          syncTransactions: async () => ({ added: [], modified: [], removed: [], accounts: [], nextCursor: "c", hasMore: false }),
          removeItem: async () => { calls.push("removeItem"); await removeItem(); },
        }) as any,
    })
  );
  return calls;
}

function plaidRow(id = "c-plaid", extra: Record<string, unknown> = {}) {
  const s = seal({ accessToken: "access-test-0001", itemId: "item-test-0001" }, ORG);
  const r = {
    id, organization: ORG, category: "bank_feed", provider: "plaid", label: "First Platypus Bank", status: "active", secret: s.sealed,
    key_version: s.keyVersion, secret_hint: null, settings: null, last_ok_at: null, last_error: null, sync_cursor: null, last_synced_at: null,
    institution: "ins_1", external_id: "item-test-0001", user_created: "uA", date_created: "2026-11-01T00:00:00.000Z", date_updated: "2026-11-01T00:00:00.000Z", ...extra,
  };
  state.db.hoa_connections.push(r);
  return r;
}

const SECRET_MARKERS = ["cs1.", "\"secret\"", "key_version"];
const leaks = (answer: unknown) => SECRET_MARKERS.filter((m) => JSON.stringify(answer).includes(m));

// ── Who ─────────────────────────────────────────────────────────────────────

describe("who may call the admin routes", () => {
  const every = () => [
    () => list(),
    () => create({ provider: "demo", category: "access_control", label: "X" }),
    () => patch("c-access", { label: "Y" }),
    () => remove("c-access"),
    () => test("c-access"),
    () => audit(),
    () => addon({ addon: "connection_cameras", enabled: true }),
  ];

  it("401 without a session", async () => {
    as("nobody");
    for (const call of every()) await expect(call()).rejects.toMatchObject({ statusCode: 401 });
  });

  it("a member, a board seat, an outsider and a pending admin get the same 404 from every route, with nothing changed", async () => {
    const before = JSON.stringify(state.db);
    const answers = new Set<string>();
    for (const who of ["member", "board", "outsider", "pendingAdmin"] as const) {
      as(who);
      for (const call of every()) {
        const e = await call().catch((x) => x);
        answers.add(JSON.stringify({ s: e.statusCode, m: e.statusMessage, d: e.data ?? null }));
      }
    }
    expect([...answers]).toEqual([JSON.stringify({ s: 404, m: "Not found", d: null })]);
    expect(JSON.stringify(state.db)).toBe(before);
    expect(toggles).toEqual([]);
  });

  it("a security helper (who sees the data) gets 403 from every admin route", async () => {
    as("helper");
    for (const call of every()) await expect(call()).rejects.toMatchObject({ statusCode: 403 });
  });

  it("an admin of another community learns nothing here", async () => {
    as("admin");
    await expect(list({ orgId: OTHER })).rejects.toMatchObject({ statusCode: 404 });
  });
});

// ── GET ─────────────────────────────────────────────────────────────────────

describe("GET /connections", () => {
  it("the community's connections, public fields only, with the add-ons and the providers", async () => {
    const answer = await list();
    expect(answer.connections.map((c: any) => c.id)).toEqual(["c-access", "c-cams"]);
    expect(Object.keys(answer.connections[0]).sort()).toEqual(
      ["category", "date_created", "date_updated", "id", "label", "last_error", "last_ok_at", "provider", "secret_hint", "settings", "status"].sort()
    );
    expect(answer.addons).toEqual({ access_control: true, cameras: false });
    expect(answer.providers).toEqual([
      { provider: "demo", label: "Demo (sample data)", categories: ["access_control", "cameras"], credentialFields: [] },
      { provider: "swiftlane", label: "Swiftlane", categories: ["access_control"], credentialFields: [{ key: "token", label: "API token" }] },
      { provider: "verkada", label: "Verkada", categories: ["cameras"], credentialFields: [{ key: "apiKey", label: "API key" }] },
    ]);
    expect(leaks(answer)).toEqual([]);
    expect(JSON.stringify(answer)).not.toContain("Their gate");
  });

  it("leaves bank feeds out: their rows and the bank_feed category", async () => {
    plaidRow();
    state.db.hoa_connections.push({ ...state.db.hoa_connections[0], id: "c-demo-bank", category: "bank_feed" });
    const answer = await list();
    expect(answer.connections.map((c: any) => c.id)).toEqual(["c-access", "c-cams"]);
    expect(Object.keys(answer.addons)).toEqual(["access_control", "cameras"]);
    expect(answer.providers.flatMap((p: any) => p.categories)).not.toContain("bank_feed");
    expect(answer.providers.map((p: any) => p.provider)).not.toContain("plaid");
  });

  it("by slug; one request with the role context and the org gate", async () => {
    await list({ slug: "oak" });
    expect(state.requests).toEqual(["batch+context"]);
  });

  it("reads hoa_connections with the public fields: secret is never asked for", async () => {
    let asked: any = null;
    const real = (globalThis as any).getRoleContextWith;
    vi.stubGlobal("getRoleContextWith", async (e: any, orgId: string, specs: any) => {
      asked = specs;
      return real(e, orgId, specs);
    });
    try {
      await list();
    } finally {
      vi.stubGlobal("getRoleContextWith", real);
    }
    expect(asked.connections.fields).not.toContain("secret");
    expect(asked.connections.fields).not.toContain("key_version");
    expect(asked.org_gate.fields).toEqual(["id", "active_addons", "modules", "feature_locks", "is_demo"]);
  });
});

// ── POST ────────────────────────────────────────────────────────────────────

describe("POST /connections", () => {
  it("creates a demo connection: `{}` sealed for this community, the author in a second write, no secret in the answer", async () => {
    state.db.hoa_connections = state.db.hoa_connections.filter((c: any) => c.id !== "c-access");
    const answer = await create({ provider: "demo", category: "access_control", label: "  Front door  " });
    expect(answer.connection).toMatchObject({ provider: "demo", category: "access_control", label: "Front door", status: "active", secret_hint: null });
    expect(leaks(answer)).toEqual([]);
    const stored = row(answer.connection.id);
    expect(stored.user_created).toBe("uA");
    expect(stored.secret).toMatch(/^cs1\./);
    expect(mod.openCredentials(stored.secret, ORG, keys())).toEqual({});
    expect(() => mod.openCredentials(stored.secret, OTHER, keys())).toThrow();
    expect(stored.key_version).toBe(keys().current.version);
    expect(state.requests).toEqual(["batch+context", "create:hoa_connections", "update:hoa_connections"]);
  });

  it("seals a token, keeps its last four as the hint, and drops fields the provider does not take", async () => {
    tokenProvider();
    const answer = await create({ provider: "swiftlane", label: "Doors", credentials: { token: " tok_abcdefgh1234 ", other: "x" } });
    expect(answer.connection).toMatchObject({ provider: "swiftlane", category: "access_control", secret_hint: "1234" });
    expect(JSON.stringify(answer)).not.toContain("tok_abcdefgh");
    expect(mod.openCredentials(row(answer.connection.id).secret, ORG, keys())).toEqual({ token: "tok_abcdefgh1234" });
  });

  it("refuses missing credentials, a bad label, an unknown provider and a category the provider does not serve", async () => {
    tokenProvider();
    await expect(create({ provider: "swiftlane", label: "Doors", credentials: { token: "  " } })).rejects.toMatchObject({ statusCode: 400, data: { reason: "credentials_required", field: "token" } });
    await expect(create({ provider: "swiftlane", label: "", credentials: { token: "abcdefghijk" } })).rejects.toMatchObject({ data: { reason: "label_required" } });
    await expect(create({ provider: "swiftlane", label: "x".repeat(81), credentials: { token: "abcdefghijk" } })).rejects.toMatchObject({ data: { reason: "label_too_long" } });
    // Every provider is registered since step 5; Verkada stops at the Cameras add-on here.
    await expect(create({ provider: "verkada", label: "Cams" })).rejects.toMatchObject({ statusCode: 402, data: { reason: "addon_required" } });
    await expect(create({ provider: "nope", label: "Cams" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_provider" } });
    await expect(create({ provider: "swiftlane", category: "cameras", label: "Doors", credentials: { token: "abcdefghijk" } })).rejects.toMatchObject({ data: { reason: "bad_category" } });
    await expect(create({ provider: "demo", label: "Which?" })).rejects.toMatchObject({ data: { reason: "bad_category" } });
    await expect(create({ provider: "swiftlane", label: "S", credentials: { token: "abcdefghijk" }, settings: [1] })).rejects.toMatchObject({ data: { reason: "bad_settings" } });
    await expect(create({ provider: "swiftlane", label: "S", credentials: { token: "abcdefghijk" }, settings: { big: "x".repeat(9000) } })).rejects.toMatchObject({ data: { reason: "settings_too_large" } });
    expect(state.db.hoa_connections).toHaveLength(3);
  });

  it("one per community, provider and category: 409 duplicate_provider", async () => {
    await expect(create({ provider: "demo", category: "access_control", label: "Again" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "duplicate_provider" } });
  });

  it("plaid is refused on the generic create (400 provider_unavailable), whatever it is sent; bank_feed too", async () => {
    plaidWith();
    const before = state.db.hoa_connections.length;
    for (const body of [
      { provider: "plaid", label: "Bank", credentials: { accessToken: "x".repeat(20) } },
      { provider: "plaid", category: "bank_feed", label: "Bank" },
      { provider: "demo", category: "bank_feed", label: "Sample bank" },
    ]) {
      await expect(create(body)).rejects.toMatchObject({ statusCode: 400, data: { reason: "provider_unavailable" } });
    }
    expect(state.db.hoa_connections).toHaveLength(before);
  });

  it("quickbooks is refused on the generic create (400 provider_unavailable), with or without credentials; so is accounting", async () => {
    const before = state.db.hoa_connections.length;
    for (const body of [
      { provider: "quickbooks", label: "Books" },
      { provider: "quickbooks", category: "accounting", label: "Books", credentials: { accessToken: "x".repeat(20), refreshToken: "y".repeat(20) } },
      { provider: "demo", category: "accounting", label: "Sample books" },
    ]) {
      await expect(create(body)).rejects.toMatchObject({ statusCode: 400, data: { reason: "provider_unavailable" } });
    }
    // The adapter entry itself says why: its credentials only come from Intuit's sign-in.
    expect((await import("#core/server/connections")).adapterEntryOf("quickbooks")).toMatchObject({ oauth: true, credentialFields: [] });
    expect(state.db.hoa_connections).toHaveLength(before);
  });

  it("402 addon_required without the category's add-on, before anything is written", async () => {
    state.db.hoa_connections = state.db.hoa_connections.filter((c: any) => c.id !== "c-cams");
    const e = await create({ provider: "demo", category: "cameras", label: "Cams" }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 402, data: { reason: "addon_required", addon: "connection_cameras" } });
    expect(state.db.hoa_connections.map((c: any) => c.id)).toEqual(["c-access", "c-foreign"]);
  });

  it("503 not_configured with no key on the server: nothing is written", async () => {
    runtime.connectionsSecretKey = "";
    state.db.hoa_connections = state.db.hoa_connections.filter((c: any) => c.id !== "c-access");
    await expect(create({ provider: "demo", category: "access_control", label: "Front" })).rejects.toMatchObject({ statusCode: 503, data: { reason: "not_configured" } });
    expect(state.db.hoa_connections).toHaveLength(2);
  });
});

// ── PATCH ───────────────────────────────────────────────────────────────────

describe("PATCH /connections/:id", () => {
  it("renames and sets settings; the answer has no secret", async () => {
    const answer = await patch("c-access", { label: "Main door", settings: { doors: ["door-front"] } });
    expect(answer.connection).toMatchObject({ id: "c-access", label: "Main door", settings: { doors: ["door-front"] } });
    expect(leaks(answer)).toEqual([]);
  });

  it("replaces credentials: a new seal and hint, a failing connection back to active", async () => {
    tokenProvider();
    Object.assign(row("c-access"), { provider: "swiftlane", status: "failing", last_error: "Swiftlane refused…", secret_hint: "aaaa" });
    const before = row("c-access").secret;
    const answer = await patch("c-access", { credentials: { token: "new_token_9876" } });
    expect(answer.connection).toMatchObject({ status: "active", secret_hint: "9876", last_error: null });
    expect(row("c-access").secret).not.toBe(before);
    expect(mod.openCredentials(row("c-access").secret, ORG, keys())).toEqual({ token: "new_token_9876" });
    expect(leaks(answer)).toEqual([]);
  });

  it("pauses without the add-on; resuming needs it (402)", async () => {
    state.db.hoa_organizations[0].active_addons = {};
    await expect(patch("c-access", { status: "paused" })).resolves.toMatchObject({ connection: { status: "paused" } });
    await expect(patch("c-access", { status: "active" })).rejects.toMatchObject({ statusCode: 402, data: { reason: "addon_required", addon: "connection_access" } });
    expect(row("c-access").status).toBe("paused");
    state.db.hoa_organizations[0].active_addons = { connection_access: true };
    await expect(patch("c-access", { status: "active" })).resolves.toMatchObject({ connection: { status: "active" } });
  });

  it("refuses `failing` from a browser, an empty change, and another community's connection (404)", async () => {
    await expect(patch("c-access", { status: "failing" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_status" } });
    await expect(patch("c-access", {})).rejects.toMatchObject({ statusCode: 400, data: { reason: "nothing_to_change" } });
    await expect(patch("c-foreign", { label: "Mine now" })).rejects.toMatchObject({ statusCode: 404 });
    expect(row("c-foreign").label).toBe("Their gate");
  });
});

// ── The demo community ──────────────────────────────────────────────────────

describe("the demo community takes sample data only", () => {
  it("offers only the demo provider", async () => {
    state.db.hoa_organizations[0].is_demo = true;
    expect((await list()).providers.map((p: any) => p.provider)).toEqual(["demo"]);
  });

  it("refuses a real provider (403 demo_sample_only) and writes nothing", async () => {
    tokenProvider();
    state.db.hoa_organizations[0].is_demo = true;
    const before = state.db.hoa_connections.length;
    await expect(create({ provider: "swiftlane", label: "Doors", credentials: { token: "tok_abcdefgh1234" } })).rejects.toMatchObject({
      statusCode: 403,
      data: { reason: "demo_sample_only" },
    });
    expect(state.db.hoa_connections).toHaveLength(before);
  });

  it("refuses new credentials on a real provider's row; a demo connection is still made", async () => {
    tokenProvider();
    state.db.hoa_organizations[0].is_demo = true;
    Object.assign(row("c-access"), { provider: "swiftlane" });
    const before = row("c-access").secret;
    await expect(patch("c-access", { credentials: { token: "new_token_9876" } })).rejects.toMatchObject({ statusCode: 403, data: { reason: "demo_sample_only" } });
    expect(row("c-access").secret).toBe(before);
    state.db.hoa_connections = state.db.hoa_connections.filter((c: any) => c.id !== "c-access");
    await expect(create({ provider: "demo", category: "access_control", label: "Lobby" })).resolves.toMatchObject({ connection: { provider: "demo" } });
  });

  it("a member of the demo still gets the plain 404 first", async () => {
    tokenProvider();
    state.db.hoa_organizations[0].is_demo = true;
    as("member");
    await expect(create({ provider: "swiftlane", label: "Doors", credentials: { token: "tok_abcdefgh1234" } })).rejects.toMatchObject({ statusCode: 404, statusMessage: "Not found" });
  });
});

// ── DELETE ──────────────────────────────────────────────────────────────────

describe("DELETE /connections/:id", () => {
  it("removes the row and its sealed secret; the audit keeps its rows", async () => {
    state.db.hoa_organizations[0].active_addons = {};
    await expect(remove("c-access")).resolves.toEqual({ deleted: "c-access" });
    expect(row("c-access")).toBeUndefined();
    expect(state.db.hoa_connection_views.filter((v: any) => v.organization === ORG)).toHaveLength(4);
  });

  it("another community's connection is 404 and stays", async () => {
    await expect(remove("c-foreign")).rejects.toMatchObject({ statusCode: 404 });
    expect(row("c-foreign")).toBeDefined();
  });
});

// ── Test ────────────────────────────────────────────────────────────────────

describe("DELETE /connections/:id: a Plaid connection", () => {
  it("removes the Item at Plaid first, then deletes the row", async () => {
    const calls = plaidWith();
    plaidRow();
    await expect(remove("c-plaid")).resolves.toEqual({ deleted: "c-plaid" });
    expect(calls).toEqual(["removeItem"]);
    expect(row("c-plaid")).toBeUndefined();
  });

  it("a failed removal answers 502 and keeps the row, secret and all", async () => {
    const calls = plaidWith(async () => { throw new Error("plaid down"); });
    plaidRow();
    await expect(remove("c-plaid")).rejects.toMatchObject({ statusCode: 502 });
    expect(calls).toEqual(["removeItem"]);
    expect(row("c-plaid")).toBeDefined();
  });

  it("another provider's delete calls no removeItem", async () => {
    const calls = plaidWith();
    await remove("c-access");
    expect(calls).toEqual([]);
  });
});

describe("PATCH /connections/:id: a Plaid connection", () => {
  it("cannot be paused or given typed credentials (400), nothing changes; a rename is fine", async () => {
    plaidWith();
    plaidRow();
    await expect(patch("c-plaid", { status: "paused" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_status" } });
    await expect(patch("c-plaid", { credentials: { accessToken: "x".repeat(20) } })).rejects.toMatchObject({ statusCode: 400, data: { reason: "provider_unavailable" } });
    expect(row("c-plaid")).toMatchObject({ status: "active", label: "First Platypus Bank" });
    await expect(patch("c-plaid", { label: "Bank" })).resolves.toMatchObject({ connection: { label: "Bank" } });
  });
});

describe("DELETE: an Item already gone at Plaid", () => {
  it("ITEM_NOT_FOUND counts as removed: the row goes; any other failure keeps it", async () => {
    plaidWith(async () => { throw Object.assign(new Error("gone"), { code: "ITEM_NOT_FOUND" }); });
    plaidRow();
    await expect(remove("c-plaid")).resolves.toEqual({ deleted: "c-plaid" });
    expect(row("c-plaid")).toBeUndefined();
  });
});

describe("pausing", () => {
  it("a Plaid connection is removed at Plaid before it is paused; one whose removal fails is left active", async () => {
    let fail = false;
    const calls = plaidWith(async () => { if (fail) throw new Error("plaid down"); });
    plaidRow("c-plaid-a");
    plaidRow("c-plaid-b");
    const { pauseConnections } = await import("#core/server/connections/pause");
    fail = false;
    await expect(pauseConnections(ORG, ["bank_feed"])).resolves.toBe(2);
    expect(calls).toEqual(["removeItem", "removeItem"]);
    expect(row("c-plaid-a").status).toBe("paused");

    state.db.hoa_connections.find((c: any) => c.id === "c-plaid-b").status = "active";
    fail = true;
    calls.length = 0;
    await expect(pauseConnections(ORG, ["bank_feed"])).resolves.toBe(0);
    expect(row("c-plaid-b").status).toBe("active");
  });

  it("other providers are paused with no removeItem", async () => {
    const calls = plaidWith();
    const { pauseConnections } = await import("#core/server/connections/pause");
    await expect(pauseConnections(ORG, ["access_control"])).resolves.toBe(1);
    expect(calls).toEqual([]);
  });
});

describe("POST /connections/:id/test", () => {
  it("ok: last_ok_at written, the error cleared, no secret in the answer", async () => {
    row("c-access").last_error = "old";
    const answer = await test("c-access");
    expect(answer).toMatchObject({ ok: true, connection: { id: "c-access", status: "active", last_error: null } });
    expect(answer.connection.last_ok_at).toBeTruthy();
    expect(leaks(answer)).toEqual([]);
  });

  it("a 401 from the provider sets failing with our own sentence; the provider's body never appears", async () => {
    demoWith(async () => {
      throw Object.assign(new mod.ProviderHttpError(401), { body: "secret provider detail" });
    });
    const answer = await test("c-access");
    expect(answer).toMatchObject({ ok: false, reason: "provider_auth", connection: { status: "failing" } });
    expect(answer.message).toBe("Demo (sample data) refused the saved credentials. An admin needs to replace them.");
    expect(row("c-access").last_error).toBe(answer.message);
    expect(JSON.stringify(answer)).not.toContain("secret provider detail");
  });

  it("a failed test() result is recorded the same way; a 500 is provider_down and leaves the status", async () => {
    demoWith(async () => ({ ok: false, reason: "provider_down", detail: "x" }));
    await expect(test("c-access")).resolves.toMatchObject({ ok: false, reason: "provider_down", connection: { status: "active" } });
    restore.pop()!();
    demoWith(async () => {
      throw new mod.ProviderHttpError(500);
    });
    await expect(test("c-access")).resolves.toMatchObject({ ok: false, reason: "provider_down" });
  });

  it("a paused connection can be tested and stays paused", async () => {
    state.db.hoa_organizations[0].active_addons = { connection_access: true, connection_cameras: true };
    await expect(test("c-cams")).resolves.toMatchObject({ ok: true, connection: { status: "paused" } });
  });

  it("402 without the add-on; 404 for another community's", async () => {
    await expect(test("c-cams")).rejects.toMatchObject({ statusCode: 402, data: { addon: "connection_cameras" } });
    await expect(test("c-foreign")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("no key on the server: 503 \"Connections are not configured\" for the admin, nothing written", async () => {
    runtime.connectionsSecretKey = undefined;
    await expect(test("c-access")).rejects.toMatchObject({ statusCode: 503, data: { reason: "not_configured" }, statusMessage: "Connections are not configured on this server yet." });
    expect(row("c-access").status).toBe("active");
  });

  it("credentials sealed for another community do not open here: failing, and an admin replaces them", async () => {
    row("c-access").secret = row("c-foreign").secret;
    await expect(test("c-access")).resolves.toMatchObject({ ok: false, reason: "provider_auth", connection: { status: "failing" } });
    expect(row("c-access").last_error).toBe("The saved credentials no longer open. An admin needs to replace them.");
  });
});

// ── Audit ───────────────────────────────────────────────────────────────────

describe("GET /connections/audit", () => {
  it("this community's views, newest first, with who, what and which connection", async () => {
    const { body } = await audit();
    expect(body.total).toBe(4);
    expect(body.views.map((v: any) => v.id)).toEqual(["v4", "v3", "v2", "v1"]);
    expect(body.views[1]).toMatchObject({ kind: "event_list", kindLabel: "Door activity", user: { id: "uS", name: "Sam Security" }, connection: { id: "c-access", label: "Front entrance", provider: "demo" } });
    expect(body.views[0]).toMatchObject({ user: null, connection: null });
    expect(JSON.stringify(body)).not.toContain("theirs");
    expect(state.requests).toEqual(["batch+context"]);
  });

  it("filters by person, kind and dates; pages", async () => {
    expect((await audit({ user: "uS" })).body.views.map((v: any) => v.id)).toEqual(["v3", "v2"]);
    expect((await audit({ kind: "event_photo" })).body.views.map((v: any) => v.id)).toEqual(["v2"]);
    expect((await audit({ from: "2026-11-02", to: "2026-11-03" })).body.views.map((v: any) => v.id)).toEqual(["v3", "v2"]);
    const page2 = (await audit({ limit: 3, page: 2 })).body;
    expect(page2).toMatchObject({ total: 4, page: 2, limit: 3 });
    expect(page2.views.map((v: any) => v.id)).toEqual(["v1"]);
  });

  it("refuses a bad filter (after deciding who asks)", async () => {
    await expect(audit({ kind: "everything" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_filter" } });
    await expect(audit({ from: "yesterday" })).rejects.toMatchObject({ statusCode: 400 });
    as("member");
    await expect(audit({ kind: "everything" })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("?format=csv: every matching row as a download; a formula-shaped cell is defused", async () => {
    const { body, headers } = await audit({ format: "csv" });
    expect(headers["Content-Type"]).toBe("text/csv; charset=utf-8");
    expect(headers["Content-Disposition"]).toContain("attachment");
    expect(headers["Cache-Control"]).toBe("private, no-store");
    const lines = String(body).split("\n");
    expect(lines[0]).toBe("When (UTC),Person,Opened,Subject,Connection,Provider");
    expect(lines).toHaveLength(5);
    expect(lines[1]).toBe("2026-11-04T10:00:00.000Z,Removed person,Doors,,Removed connection,");
    expect(lines[3]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(String(body)).not.toContain("theirs");
  });

  it("stays readable without the add-ons", async () => {
    state.db.hoa_organizations[0].active_addons = {};
    await expect(audit()).resolves.toMatchObject({ body: { total: 4 } });
  });
});

// ── Add-on toggle ───────────────────────────────────────────────────────────

describe("POST /connections/addon", () => {
  it("turning an add-on off pauses that category's connections and no other", async () => {
    row("c-cams").status = "active";
    state.db.hoa_organizations[0].active_addons = { connection_access: true, connection_cameras: true };
    await expect(addon({ addon: "connection_access", enabled: false })).resolves.toEqual({ addon: "connection_access", enabled: false, paused: 1 });
    expect(row("c-access").status).toBe("paused");
    expect(row("c-cams").status).toBe("active");
    expect(row("c-foreign").status).toBe("active");
  });

  it("turning one on resumes nothing", async () => {
    await expect(addon({ addon: "connection_cameras", enabled: true })).resolves.toMatchObject({ enabled: true, paused: 0 });
    expect(row("c-cams").status).toBe("paused");
    expect(state.db.hoa_organizations[0].active_addons).toEqual({ connection_access: true, connection_cameras: true });
  });

  it("takes connection add-ons only", async () => {
    await expect(addon({ addon: "extra_storage_100", enabled: true })).rejects.toMatchObject({ statusCode: 400 });
    expect(toggles).toEqual([]);
  });
});

// ── The adapter-call helper ─────────────────────────────────────────────────

describe("withConnection", () => {
  const sealedRow = () => ({ ...row("c-access") });

  it("gives up after the timeout: provider_timeout, our sentence, the adapter's signal aborted", async () => {
    let signal: AbortSignal | null = null;
    restore.push(
      mod.registerAdapter({
        provider: "demo",
        credentialFields: [],
        create: (_c, ctx) => {
          signal = ctx.signal;
          return { ...mod.demoAccessAdapter(), listDoors: () => new Promise(() => {}) } as any;
        },
      })
    );
    const e = await mod.withConnection(sealedRow(), (a: any) => a.listDoors(), { timeoutMs: 20, keys: keys() }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 502, data: { reason: "provider_timeout" } });
    expect(e.statusMessage).toBe("Demo (sample data) didn't answer within 10 seconds. Try again in a few minutes.");
    expect(signal!.aborted).toBe(true);
    expect(row("c-access")).toMatchObject({ status: "active", last_error: e.statusMessage });
  });

  it("a paused connection is not called (409) unless allowed", async () => {
    const paused = { ...sealedRow(), status: "paused" };
    await expect(mod.withConnection(paused, (a: any) => a.listDoors(), { keys: keys() })).rejects.toMatchObject({ statusCode: 409, data: { reason: "connection_paused" } });
    await expect(mod.withConnection(paused, (a: any) => a.listDoors(), { keys: keys(), allowPaused: true })).resolves.toHaveLength(4);
  });

  it("a success after a recent one is not written again; a success after a failure is", async () => {
    const now = new Date("2026-12-04T12:00:00.000Z");
    state.requests = [];
    await mod.withConnection({ ...sealedRow(), last_ok_at: "2026-12-04T11:59:30.000Z" }, (a: any) => a.listDoors(), { keys: keys(), now: () => now });
    expect(state.requests).toEqual([]);
    await mod.withConnection({ ...sealedRow(), last_ok_at: "2026-12-04T11:59:30.000Z", status: "failing" }, (a: any) => a.listDoors(), { keys: keys(), now: () => now });
    expect(state.requests).toEqual(["update:hoa_connections"]);
    expect(row("c-access")).toMatchObject({ status: "active", last_ok_at: now.toISOString(), last_error: null });
  });

  it("a 403 sets failing; a failed outcome write never hides the answer", async () => {
    demoWith(async () => {
      throw new mod.ProviderHttpError(403);
    });
    await expect(mod.withConnection(sealedRow(), (a: any) => a.test(), { keys: keys() })).rejects.toMatchObject({ statusCode: 502, data: { reason: "provider_auth" } });
    expect(row("c-access").status).toBe("failing");
    state.failWrite = { cmd: "update", collection: "hoa_connections" };
    row("c-access").status = "active";
    await expect(mod.withConnection(sealedRow(), (a: any) => a.test(), { keys: keys() })).rejects.toMatchObject({ statusCode: 502 });
  });
});
