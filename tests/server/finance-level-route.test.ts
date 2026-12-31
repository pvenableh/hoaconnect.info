/**
 * PATCH /api/org/finance-level (docs/spec-finance-levels.md §4, Decided 6):
 * admin only, the modules map merged, Records refused while charges or
 * schedules are open, the board-only ledger entry, and no write for a no-op.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  updateItem: (collection: string, id: string, data: any) => ({ cmd: "update", collection, id, data }),
  readItems: (collection: string) => ({ cmd: "read", collection }),
}));

const ORG = "org-1";
const state: any = { admin: true, user: true, org: null, open: [], schedules: [], funds: [], allocations: [], writes: [], ledger: [], failLedger: false };
let patch: (e: any) => Promise<any>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("requireUserSession", async () => {
    if (!state.user) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: "uA" } };
  });
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!state.admin) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: "uA" };
  });
  vi.stubGlobal("readFundRows", async () => ({
    funds: state.funds, allocations: state.allocations, expenses: [], transfers: [], coveredFees: [], loans: [],
    org: state.org ? [state.org] : [], open: state.open, schedules: state.schedules,
  }));
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => (op.cmd === "read" ? state.paused : (state.writes.push(op), {})) }));
  vi.stubGlobal("ledgerActorFor", async () => ({ userId: "uA", name: "Ada", email: null }));
  vi.stubGlobal("writeAuditEntry", async (entry: any) => {
    if (state.failLedger) throw new Error("ledger down");
    state.ledger.push(entry);
    return "led-1";
  });
  patch = (await import("#core/server/api/org/finance-level.patch")).default;
});

beforeEach(() => {
  Object.assign(state, {
    admin: true, user: true, open: [], schedules: [], paused: [], writes: [], ledger: [], failLedger: false,
    org: { id: ORG, name: "Oak HOA", modules: { finance_level: "track", payments: true, feed: false } },
    funds: [
      { id: "f-op", organization: ORG, kind: "operating", status: "active", opening_balance: "0", name: "Operating" },
      { id: "f-res", organization: ORG, kind: "reserve", status: "active", opening_balance: "1500.00", name: "Reserve" },
    ],
    allocations: [],
  });
});

const call = (level: unknown, orgId = ORG) => patch({ __body: { orgId, level } });
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);

describe("PATCH org/finance-level", () => {
  it("401 signed out, 403 for a non-admin, 400 for a bad level, writing nothing", async () => {
    state.user = false;
    expect(await status(call("collect"))).toBe(401);
    state.user = true;
    state.admin = false;
    expect(await status(call("collect"))).toBe(403);
    state.admin = true;
    expect(await status(call("gold"))).toBe(400);
    expect(await status(patch({ __body: { level: "collect" } }))).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("merges the modules map, keeping every other key, and writes the board-only ledger entry", async () => {
    const r = await call("collect");
    expect(r).toMatchObject({ level: "collect", changed: true, recorded: true });
    expect(r.hides).toContain("funds");
    expect(r.warnings.join(" ")).toContain("Reserve still holds $1,500.00");
    expect(state.writes).toEqual([
      { cmd: "update", collection: "hoa_organizations", id: ORG, data: { modules: { finance_level: "collect", payments: true, feed: false } } },
    ]);
    expect(state.ledger).toHaveLength(1);
    expect(state.ledger[0]).toMatchObject({ event_type: "finance_level_changed", visibility: "board", summary: "Finances set to Collect (was Track)." });
  });

  it("an unset level reads Collect: Collect to Collect changes nothing, and Track from unset records 'was Collect'", async () => {
    state.org.modules = { feed: false };
    expect((await call("collect")).changed).toBe(false); // pins the level in the map; no entry for an unchanged level
    expect(state.writes).toHaveLength(1);
    expect(state.ledger).toEqual([]);
    state.writes.length = 0;
    state.org.modules = null;
    await call("track");
    expect(state.writes[0].data.modules).toEqual({ finance_level: "track" });
    expect(state.ledger[0].summary).toBe("Finances set to Track (was Collect).");
  });

  it("choosing the level already set writes nothing", async () => {
    expect(await call("track")).toMatchObject({ changed: false, recorded: false });
    expect(state.writes).toEqual([]);
    expect(state.ledger).toEqual([]);
  });

  it("refuses Records with an open charge or an active schedule (409), writing nothing", async () => {
    state.open = [{ id: "c1" }];
    expect(await status(call("records"))).toBe(409);
    state.open = [];
    state.schedules = [{ id: "s1" }];
    expect(await status(call("records"))).toBe(409);
    expect(state.writes).toEqual([]);
    state.schedules = [];
    expect((await call("records")).level).toBe("records");
  });

  it("a failed ledger write does not undo the change", async () => {
    state.failLedger = true;
    expect(await call("collect")).toMatchObject({ changed: true, recorded: false });
    expect(state.writes).toHaveLength(1);
  });

  it("404 for a community that is not there", async () => {
    state.org = null;
    expect(await status(call("collect"))).toBe(404);
  });
});

describe("funds coming back (plan-payments-easy Decided 13)", () => {
  const line = (id: string, fund: string) => ({ id, status: "active", fund, cadence: "monthly", start_date: "2026-01-01", generate_days_ahead: 14, last_generated_period: "2026-05" });

  it("moves a paused line past the months that fell due, before the level is written", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-13T15:00:00Z") });
    state.org.modules = { finance_level: "collect" };
    state.paused = [line("s-res", "f-res"), line("s-op", "f-op")];
    await call("track");
    vi.useRealTimers();
    expect(state.writes).toEqual([
      { cmd: "update", collection: "payment_schedules", id: "s-res", data: { last_generated_period: "2026-12" } },
      { cmd: "update", collection: "hoa_organizations", id: ORG, data: { modules: { finance_level: "track" } } },
    ]);
  });

  it("touches no line when the level goes down", async () => {
    state.paused = [line("s-res", "f-res")];
    await call("collect");
    expect(state.writes.map((w: any) => w.collection)).toEqual(["hoa_organizations"]);
  });
});
