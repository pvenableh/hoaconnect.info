/**
 * GET /api/org/setup-progress and POST /api/org/go-live
 * (docs/spec-setup-progress.md). The org row and five counts go as one batch
 * with the caller's standing; a non-admin is refused before any row is used.
 * Go live stamps launched_at only when every required step is done, and once.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { setupProgressSpecs } from "#core/server/utils/setup-progress";

vi.mock("@directus/sdk", () => ({
  updateItem: (collection: string, id: string, payload: unknown) => ({ op: "update", collection, id, payload }),
}));

const HOME = "org-home";
const OTHER = "org-other";

let admins: string[];
let session: { user: { id: string } } | null;
let org: Record<string, any> | null;
let counts: Record<string, number>;
let batches: { orgId: string; keys: string[]; need: string; specs: Record<string, any> }[];
let writes: any[];

const readyOrg = () => ({
  id: HOME,
  declared_units: 4,
  modules: { payments: true },
  connect_onboarding_status: "active",
  hero: null,
  launched_at: null,
  settings: { logo: "file-1", description: "On the river" },
});
const readyCounts = () => ({ sp_units: 4, sp_members: 3, sp_invitations: 0, sp_board: 0, sp_dues: 1 });

beforeEach(() => {
  vi.resetModules();
  admins = [HOME];
  session = { user: { id: "me" } };
  org = readyOrg();
  counts = readyCounts();
  batches = [];
  writes = [];
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("readBody", async (e: any) => e?.__body ?? null);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireUserSession", async () => {
    if (!session) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return session;
  });
  vi.stubGlobal("checkAdminAccess", async (_e: any, orgId: string) => ({ isAdmin: admins.includes(orgId) }));
  // As the batch answers: the org row when it is the one asked for, counts as REST's text.
  vi.stubGlobal("batchWithAccessSnapshot", async (_e: any, orgId: string, specs: Record<string, any>, need: string) => {
    batches.push({ orgId, keys: Object.keys(specs), need, specs });
    const out: Record<string, any[]> = {};
    for (const [k, s] of Object.entries(specs)) {
      if (k === "sp_org") out[k] = org && s.filter.id._eq === org.id ? [org] : [];
      else out[k] = [{ count: String(counts[k] ?? 0) }];
    }
    return out;
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      writes.push(op);
      return { id: op.id };
    },
  }));
});

const get = async (query: any) => (await import("#core/server/api/org/setup-progress.get")).default({ __query: query } as any);
const goLive = async (body: any) => (await import("#core/server/api/org/go-live.post")).default({ __body: body } as any);

describe("GET /api/org/setup-progress", () => {
  it("401 without a session, 400 without orgId", async () => {
    session = null;
    await expect(get({ orgId: HOME })).rejects.toMatchObject({ statusCode: 401 });
    session = { user: { id: "me" } };
    await expect(get({})).rejects.toMatchObject({ statusCode: 400 });
  });

  it("refuses a non-admin with 403, after one batch and with no rows", async () => {
    admins = [OTHER];
    await expect(get({ orgId: HOME })).rejects.toMatchObject({ statusCode: 403 });
    expect(batches).toHaveLength(1);
  });

  it("reads the org and five counts as one base batch, scoped to that community", async () => {
    await get({ orgId: HOME });
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({ orgId: HOME, need: "base" });
    expect(batches[0].keys.sort()).toEqual(["sp_board", "sp_dues", "sp_invitations", "sp_members", "sp_org", "sp_units"]);
    expect(JSON.stringify(batches[0].specs)).not.toContain(OTHER);
  });

  it("404 when the community does not exist", async () => {
    org = null;
    await expect(get({ orgId: HOME })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("answers the checklist from the counts", async () => {
    counts.sp_units = 2;
    const p = await get({ orgId: HOME });
    expect(p.state).toBe("setting_up");
    expect(p.canGoLive).toBe(false);
    expect(p.steps.find((s: any) => s.key === "units")).toMatchObject({ done: false, count: 2, target: 4 });
    expect(p.required).toEqual({ done: 3, of: 4 });
  });
});

describe("POST /api/org/go-live", () => {
  it("401, 400 and 403 as the read does, writing nothing", async () => {
    session = null;
    await expect(goLive({ orgId: HOME })).rejects.toMatchObject({ statusCode: 401 });
    session = { user: { id: "me" } };
    await expect(goLive({})).rejects.toMatchObject({ statusCode: 400 });
    admins = [];
    await expect(goLive({ orgId: HOME })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes).toEqual([]);
  });

  it("409 naming the required steps still open, writing nothing", async () => {
    counts.sp_dues = 0;
    org!.connect_onboarding_status = "pending";
    await expect(goLive({ orgId: HOME })).rejects.toMatchObject({
      statusCode: 409,
      message: "Finish these first: Payouts connected, First dues schedule",
      data: { missing: ["payouts", "dues"] },
    });
    expect(writes).toEqual([]);
  });

  it("optional steps do not block: stamps launched_at once and answers running", async () => {
    org!.settings = null;
    org!.modules = { payments: true };
    const p = await goLive({ orgId: HOME });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ op: "update", collection: "hoa_organizations", id: HOME });
    expect(Date.parse(writes[0].payload.launched_at)).not.toBeNaN();
    expect(Object.keys(writes[0].payload)).toEqual(["launched_at"]);
    expect(p).toMatchObject({ state: "running", launched: true, canGoLive: false, launchedAt: writes[0].payload.launched_at });
  });

  it("already running: answers the existing date and writes nothing", async () => {
    org!.launched_at = "2026-11-30T09:00:00.000Z";
    counts.sp_dues = 0;
    const p = await goLive({ orgId: HOME });
    expect(writes).toEqual([]);
    expect(p).toMatchObject({ state: "running", launchedAt: "2026-11-30T09:00:00.000Z" });
  });

  it("503 naming the script when the field has not been added", async () => {
    delete org!.launched_at;
    await expect(goLive({ orgId: HOME })).rejects.toMatchObject({ statusCode: 503 });
    expect(writes).toEqual([]);
  });
});

describe("setupProgressSpecs", () => {
  it("counts current, published board terms through the member's community", () => {
    const s = setupProgressSpecs(HOME, "2026-12-01") as any;
    expect(s.sp_board.filter._and[0]).toEqual({ hoa_member: { organization: { _eq: HOME } } });
    expect(JSON.stringify(s.sp_board.filter)).toContain("2026-12-01");
    expect(s.sp_dues.filter.status).toEqual({ _in: ["active", "paused"] });
    expect(s.sp_invitations.filter.invitation_status).toEqual({ _in: ["pending", "accepted"] });
  });
});
