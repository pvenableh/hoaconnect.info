import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DEMO_CONNECTION_ADDONS,
  DEMO_CONNECTION_LABELS,
  demoAddonsWithConnections,
  demoConnectionId,
  planDemoConnections,
  seedDemoConnections,
} from "../../core/shared/demo/connections";
import { connectionKeysFrom, openCredentials, sealCredentials } from "../../core/server/utils/connection-secrets";
import { PROVIDER_CATEGORIES, providerServes } from "../../core/shared/connections/records";

const ORG = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-04T12:00:00Z");
const KEYS = connectionKeysFrom(randomBytes(32).toString("base64"));
const OTHER_KEYS = connectionKeysFrom(randomBytes(32).toString("base64"));

describe("planDemoConnections", () => {
  it("one demo connection per category, active, with no hint or settings", () => {
    const rows = planDemoConnections(ORG);
    expect(rows.map((r) => [r.category, r.provider, r.label, r.status])).toEqual([
      ["access_control", "demo", DEMO_CONNECTION_LABELS.access, "active"],
      ["cameras", "demo", DEMO_CONNECTION_LABELS.cameras, "active"],
    ]);
    for (const r of rows) {
      expect(providerServes(r.provider, r.category)).toBe(true);
      expect(r.secret_hint).toBeNull();
      expect(r).not.toHaveProperty("secret");
    }
  });

  it("names the demo provider only, never a real one", () => {
    expect(new Set(planDemoConnections(ORG).map((r) => r.provider))).toEqual(new Set(["demo"]));
    expect(PROVIDER_CATEGORIES.demo).toEqual(expect.arrayContaining(["access_control", "cameras"]));
  });

  it("ids are per community and stable", () => {
    expect(planDemoConnections(ORG)).toEqual(planDemoConnections(ORG));
    expect(demoConnectionId(ORG, "access")).not.toBe(demoConnectionId("22222222-2222-4222-8222-222222222222", "access"));
    expect(demoConnectionId(ORG, "access")).not.toBe(demoConnectionId(ORG, "cameras"));
  });

  it("turns both add-ons on and keeps the others; null when already on", () => {
    expect(demoAddonsWithConnections(null)).toEqual({ connection_access: true, connection_cameras: true });
    expect(demoAddonsWithConnections({ storage_50gb: true, connection_access: true })).toEqual({
      storage_50gb: true,
      connection_access: true,
      connection_cameras: true,
    });
    expect(demoAddonsWithConnections({ connection_access: true, connection_cameras: true, x: false })).toBeNull();
  });
});

// ── The writer, against an in-memory Directus ────────────────────────────────

type Row = Record<string, any>;
function fakeDirectus(extra: Partial<Record<string, Row[]>> = {}, opts: { noCollection?: boolean } = {}) {
  const t: Record<string, Row[]> = {
    hoa_organizations: [{ id: ORG, is_demo: true, active_addons: null }],
    hoa_connections: [],
    hoa_connection_views: [],
    ...extra,
  } as Record<string, Row[]>;
  const writes: { method: string; path: string; body?: any }[] = [];
  let n = 0;
  const tab = (name: string) => (t[name] ??= []);
  const match = (row: Row, f: Row): boolean =>
    Object.entries(f ?? {}).every(([k, c]: [string, any]) => ("_eq" in c ? (row[k] ?? null) === c._eq : "_in" in c ? c._in.includes(row[k]) : true));
  const dx = async (endpoint: string, options: RequestInit = {}): Promise<any> => {
    const url = new URL(`https://x${endpoint}`);
    const method = (options.method || "GET").toUpperCase();
    const seg = url.pathname.split("/").filter(Boolean);
    if (seg[0] === "fields") {
      if (opts.noCollection) throw new Error("HTTP 403");
      return { data: {} };
    }
    const name = seg[1]!;
    const id = seg[2];
    const rows = tab(name);
    const body = options.body == null ? undefined : JSON.parse(String(options.body));
    if (method !== "GET") writes.push({ method, path: url.pathname, body });
    if (method === "GET") {
      if (id) return { data: rows.find((r) => r.id === id) ?? null };
      return { data: rows.filter((r) => match(r, JSON.parse(url.searchParams.get("filter") || "{}"))) };
    }
    if (method === "POST") {
      const row = { id: body.id ?? `id-${++n}`, user_created: "token-user", ...body };
      rows.push(row);
      return { data: row };
    }
    if (method === "PATCH") {
      const row = rows.find((r) => r.id === id);
      if (!row) throw new Error(`fake: PATCH ${endpoint}: no row`);
      Object.assign(row, body);
      return { data: row };
    }
    if (method === "DELETE") {
      t[name] = rows.filter((r) => !body.includes(r.id));
      return null;
    }
    throw new Error(`fake: ${method} ${endpoint}`);
  };
  const findOne = async (collection: string, filter: any) => tab(collection).find((r) => match(r, filter)) ?? null;
  const logs: string[] = [];
  return { t, writes, logs, ctx: (dry = false) => ({ dx, findOne, dry, log: (m: string) => logs.push(m), now: NOW }) };
}

const target = (keys: typeof KEYS | null = KEYS) => ({ orgId: ORG, adminUserId: "user-admin", keys });

describe("seedDemoConnections", () => {
  it("turns the add-ons on and writes both connections with a sealed {} that opens, authored by the demo admin", async () => {
    const d = fakeDirectus();
    await seedDemoConnections(d.ctx(), target());
    expect(d.t.hoa_organizations![0]!.active_addons).toEqual({ connection_access: true, connection_cameras: true });
    const rows = d.t.hoa_connections!;
    expect(rows.map((r) => r.id)).toEqual([demoConnectionId(ORG, "access"), demoConnectionId(ORG, "cameras")]);
    for (const r of rows) {
      expect(r.user_created).toBe("user-admin");
      expect(r.key_version).toBe(KEYS.current.version);
      expect(openCredentials(r.secret, ORG, KEYS)).toEqual({});
    }
  });

  it("a second run writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoConnections(d.ctx(), target());
    const before = d.writes.length;
    await seedDemoConnections(d.ctx(), target());
    expect(d.writes.slice(before)).toEqual([]);
    expect(d.logs.at(-1)).toMatch(/already current/);
  });

  it("removes connections it did not make, puts back what a visitor changed and clears the view log", async () => {
    const d = fakeDirectus({
      hoa_connections: [{ id: "visitor", organization: ORG, provider: "swiftlane", category: "access_control", secret: "x" }],
      hoa_connection_views: Array.from({ length: 3 }, (_, i) => ({ id: `v${i}`, organization: ORG })).concat([{ id: "other", organization: "elsewhere" }]),
    });
    await seedDemoConnections(d.ctx(), target());
    expect(d.t.hoa_connections!.map((r) => r.provider)).toEqual(["demo", "demo"]);
    expect(d.t.hoa_connection_views!.map((v) => v.id)).toEqual(["other"]);

    const access = d.t.hoa_connections!.find((r) => r.category === "access_control")!;
    Object.assign(access, { label: "Renamed", status: "paused", settings: { doors: ["d1"] }, last_error: "x" });
    await seedDemoConnections(d.ctx(), target());
    expect(access).toMatchObject({ label: DEMO_CONNECTION_LABELS.access, status: "active", settings: null, last_error: null });
  });

  it("reseals a secret sealed with another key or for another community", async () => {
    const d = fakeDirectus();
    await seedDemoConnections(d.ctx(), target());
    const [access, cameras] = d.t.hoa_connections!;
    access!.secret = sealCredentials({}, ORG, OTHER_KEYS).sealed;
    cameras!.secret = sealCredentials({}, "elsewhere", KEYS).sealed;
    await seedDemoConnections(d.ctx(), target());
    for (const r of d.t.hoa_connections!) expect(openCredentials(r.secret, ORG, KEYS)).toEqual({});
  });

  it("without the key: the add-ons and the log are put right, no connection is created or touched", async () => {
    const d = fakeDirectus({ hoa_connection_views: [{ id: "v", organization: ORG }] });
    await seedDemoConnections(d.ctx(), target(null));
    expect(d.t.hoa_connections).toEqual([]);
    expect(d.t.hoa_connection_views).toEqual([]);
    expect(d.t.hoa_organizations![0]!.active_addons).toEqual({ connection_access: true, connection_cameras: true });
    expect(d.logs.some((l) => /CONNECTIONS_SECRET_KEY is not set/.test(l))).toBe(true);
  });

  it("never logs or writes anything but the sealed value", async () => {
    const d = fakeDirectus();
    await seedDemoConnections(d.ctx(), target());
    for (const w of d.writes.filter((w) => w.path === "/items/hoa_connections")) expect(w.body.secret).toMatch(/^cs1\./);
    expect(d.logs.join("\n")).not.toMatch(/cs1\./);
  });

  it("a dry run writes nothing", async () => {
    const d = fakeDirectus({ hoa_connection_views: [{ id: "v", organization: ORG }] });
    await seedDemoConnections(d.ctx(true), target());
    expect(d.writes).toEqual([]);
  });

  it("skips when the collection is not there", async () => {
    const d = fakeDirectus({}, { noCollection: true });
    await seedDemoConnections(d.ctx(), target());
    expect(d.writes).toEqual([]);
    expect(d.logs.join("\n")).toMatch(/create:connections/);
  });

  it("refuses a community that is not a demo", async () => {
    const d = fakeDirectus({ hoa_organizations: [{ id: ORG, is_demo: false }] });
    await expect(seedDemoConnections(d.ctx(), target())).rejects.toThrow(/not a demo/);
    expect(d.writes).toEqual([]);
  });

  it("names both add-ons", () => {
    expect([...DEMO_CONNECTION_ADDONS]).toEqual(["connection_access", "connection_cameras"]);
  });
});
