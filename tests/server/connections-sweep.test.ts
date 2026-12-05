/**
 * The nightly connections sweep (core/server/connections/sweep.ts, run by
 * GET /api/connections/sweep; docs/spec-connections.md, Decided 4): view rows
 * older than two years go; connections paused longer than 90 days go whole
 * (their sealed secret with them); nothing else moves; a dry run counts and
 * deletes nothing; big backlogs go in chunks; QuickBooks sync runs older
 * than a year go, and before that schema is applied the task is skipped.
 * The route is a registered Vercel cron and an ops job.
 */
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSpec } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ cmd: "read", collection, query }),
  deleteItems: (collection: string, ids: string[]) => ({ cmd: "delete", collection, ids }),
  updateItem: (collection: string, id: string, data: any) => ({ cmd: "update", collection, id, data }),
}));

let db: Record<string, any[]> = {};
const calls: string[] = [];
let qboSchemaMissing = false;
vi.stubGlobal("getTypedDirectus", () => ({
  request: async (cmd: any) => {
    calls.push(`${cmd.cmd}:${cmd.collection}`);
    if (qboSchemaMissing && String(cmd.collection).startsWith("quickbooks_")) throw Object.assign(new Error("forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });
    if (cmd.cmd === "read") return readSpec(db, { collection: cmd.collection, ...cmd.query });
    if (cmd.cmd === "update") return Object.assign(db[cmd.collection]!.find((r) => r.id === cmd.id) ?? {}, cmd.data);
    db[cmd.collection] = db[cmd.collection]!.filter((r) => !cmd.ids.includes(r.id));
    return null;
  },
}));

const KEY = randomBytes(32).toString("base64");
vi.stubGlobal("useRuntimeConfig", () => ({ connectionsSecretKey: KEY, public: {} }));
vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage ?? "error"), o));
const secrets = await import("#core/server/utils/connection-secrets");
const { registerAdapter } = await import("#core/server/connections/index");
const { sweepConnections, SWEEP_CHUNK } = await import("#core/server/connections/sweep");
const NOW = new Date("2026-12-04T03:40:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

beforeEach(() => {
  calls.length = 0;
  qboSchemaMissing = false;
  db = {
    quickbooks_sync_runs: [
      { id: "r-old", started_at: daysAgo(366) },
      { id: "r-new", started_at: daysAgo(364) },
    ],
    hoa_connection_views: [
      { id: "v-old", date_created: daysAgo(731) },
      { id: "v-edge", date_created: daysAgo(729) },
      { id: "v-new", date_created: daysAgo(1) },
    ],
    hoa_connections: [
      { id: "c-paused-old", status: "paused", date_updated: daysAgo(91), secret: "cs1.x" },
      { id: "c-paused-new", status: "paused", date_updated: daysAgo(89), secret: "cs1.x" },
      { id: "c-active-old", status: "active", date_updated: daysAgo(400), secret: "cs1.x" },
      { id: "c-failing-old", status: "failing", date_updated: daysAgo(400), secret: "cs1.x" },
    ],
  };
});

describe("sweepConnections", () => {
  it("deletes views past two years and connections paused past 90 days, nothing else", async () => {
    const r = await sweepConnections({ now: NOW });
    expect(r).toMatchObject({ dry: false, viewsDeleted: 1, connectionsDeleted: 1, runsDeleted: 1, runsCutoff: daysAgo(365) });
    expect(db.quickbooks_sync_runs!.map((x) => x.id)).toEqual(["r-new"]);
    expect(r.viewsCutoff).toBe(daysAgo(730));
    expect(r.pausedCutoff).toBe(daysAgo(90));
    expect(db.hoa_connection_views!.map((v) => v.id)).toEqual(["v-edge", "v-new"]);
    expect(db.hoa_connections!.map((c) => c.id)).toEqual(["c-paused-new", "c-active-old", "c-failing-old"]);
  });

  it("a dry run counts and deletes nothing", async () => {
    const r = await sweepConnections({ now: NOW, dry: true });
    expect(r).toMatchObject({ dry: true, viewsDeleted: 1, connectionsDeleted: 1, runsDeleted: 1 });
    expect(db.quickbooks_sync_runs).toHaveLength(2);
    expect(calls.every((c) => c.startsWith("read:"))).toBe(true);
    expect(db.hoa_connection_views).toHaveLength(3);
  });

  it("nothing to do: reads only", async () => {
    db.hoa_connection_views = [];
    db.hoa_connections = [];
    db.quickbooks_sync_runs = [];
    await expect(sweepConnections({ now: NOW })).resolves.toMatchObject({ viewsDeleted: 0, connectionsDeleted: 0, runsDeleted: 0 });
    expect(calls).toEqual(["read:hoa_connection_views", "read:hoa_connections", "read:quickbooks_sync_runs"]);
  });

  it("before the QuickBooks schema is applied, the runs task is skipped and the rest still runs", async () => {
    qboSchemaMissing = true;
    const r = await sweepConnections({ now: NOW });
    expect(r).toMatchObject({ viewsDeleted: 1, connectionsDeleted: 1, runsDeleted: null });
  });

  it("a backlog goes in chunks", async () => {
    db.hoa_connection_views = Array.from({ length: SWEEP_CHUNK + 3 }, (_, i) => ({ id: `v${String(i).padStart(5, "0")}`, date_created: daysAgo(800) }));
    const r = await sweepConnections({ now: NOW });
    expect(r.viewsDeleted).toBe(SWEEP_CHUNK + 3);
    expect(calls.filter((c) => c === "delete:hoa_connection_views")).toHaveLength(2);
    expect(db.hoa_connection_views).toEqual([]);
  });
});

describe("the sweep is scheduled", () => {
  it("Vercel Cron calls the route nightly, and the ops health page knows the job", async () => {
    const crons = (await import("../../vercel.json")).default.crons as Array<{ path: string; schedule: string }>;
    const { OPS_JOBS } = await import("#core/shared/ops/jobs");
    const job = OPS_JOBS.find((j) => j.key === "connections-sweep");
    expect(job).toMatchObject({ runner: "vercel", everyMinutes: 1440, source: "/api/connections/sweep" });
    expect(crons).toContainEqual({ path: "/api/connections/sweep", schedule: job!.schedule });
  });
});

describe("a Plaid connection in the sweep", () => {
  let restore: () => void = () => {};
  const removed: string[] = [];
  let failFor = new Set<string>();

  const plaidRow = (id: string, daysOld: number) => ({
    id, organization: "org-1", category: "bank_feed", provider: "plaid", status: "paused", date_updated: daysAgo(daysOld),
    secret: secrets.sealCredentials({ accessToken: `access-${id}`, itemId: `item-${id}` }, "org-1", secrets.connectionKeysFrom(KEY)).sealed,
    settings: null, last_ok_at: null, last_error: null, label: id,
  });

  beforeEach(() => {
    removed.length = 0;
    failFor = new Set();
    db.hoa_connections!.push(plaidRow("c-plaid-old", 100), plaidRow("c-plaid-stuck", 120), plaidRow("c-plaid-new", 10));
    restore = registerAdapter({
      provider: "plaid",
      credentialFields: [],
      addable: false,
      create: (_c, { credentials }) =>
        ({
          provider: "plaid", category: "bank_feed",
          removeItem: async () => {
            const id = String(credentials.accessToken).replace("access-", "");
            removed.push(id);
            if (failFor.has(id)) throw new Error("plaid down");
          },
        }) as any,
    });
  });
  afterEach(() => restore());

  it("removes the Item at Plaid before the row is deleted, and only for rows being deleted", async () => {
    const r = await sweepConnections({ now: NOW });
    expect(r.connectionsDeleted).toBe(3);
    expect(removed.sort()).toEqual(["c-plaid-old", "c-plaid-stuck"]);
    expect(db.hoa_connections!.map((c) => c.id)).toEqual(["c-paused-new", "c-active-old", "c-failing-old", "c-plaid-new"]);
  });

  it("a row whose removal fails is kept (secret and all), tried once, and the rest still go", async () => {
    failFor.add("c-plaid-stuck");
    const r = await sweepConnections({ now: NOW });
    expect(r.connectionsDeleted).toBe(2);
    expect(removed.filter((id) => id === "c-plaid-stuck")).toHaveLength(1);
    expect(db.hoa_connections!.map((c) => c.id)).toContain("c-plaid-stuck");
    expect(db.hoa_connections!.map((c) => c.id)).not.toContain("c-plaid-old");
  });

  it("a dry run calls Plaid for nothing", async () => {
    await sweepConnections({ now: NOW, dry: true });
    expect(removed).toEqual([]);
    expect(db.hoa_connections).toHaveLength(7);
  });
});
