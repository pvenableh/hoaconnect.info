/**
 * The server's add-on and module checks (core/server/utils/addons.ts;
 * docs/spec-connections.md, "Paid add-on and the server check"): 402
 * `addon_required` without the add-on, 404 `module_off` with the module off,
 * answered from the row the route's own batch read (no read of their own),
 * and one read kept for the request when the route did not batch it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage), o));
const reads: any[] = [];
let orgRow: Record<string, unknown> | null = null;
vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
  reads.push(specs);
  return Object.fromEntries(Object.keys(specs).map((k) => [k, orgRow ? [orgRow] : []]));
});

const {
  ORG_GATE_KEY,
  addonOn,
  gateOn,
  moduleOn,
  orgGateSpecs,
  rememberOrgGate,
  requireAddon,
  requireAnyModule,
  requireModule,
} = await import("#core/server/utils/addons");

const ev = () => ({ context: {} }) as any;

beforeEach(() => {
  reads.length = 0;
  orgRow = null;
});

describe("orgGateSpecs", () => {
  it("one hoa_organizations row by id: add-ons, modules, demo", () => {
    expect(orgGateSpecs("org-1")).toEqual({
      [ORG_GATE_KEY]: {
        collection: "hoa_organizations",
        filter: { id: { _eq: "org-1" } },
        fields: ["id", "active_addons", "modules", "feature_locks", "is_demo"],
        limit: 1,
      },
    });
  });
});

describe("moduleOn and addonOn", () => {
  it("a missing, null or true module key is on; only false is off", () => {
    expect(moduleOn(null, "security")).toBe(true);
    expect(moduleOn({}, "security")).toBe(true);
    expect(moduleOn({ security: null }, "security")).toBe(true);
    expect(moduleOn({ security: true }, "security")).toBe(true);
    expect(moduleOn({ security: false }, "security")).toBe(false);
    expect(moduleOn({ pages: false }, "security")).toBe(true);
  });

  it("an add-on is on only when its key is truthy", () => {
    expect(addonOn({ active_addons: { connection_access: true } }, "connection_access")).toBe(true);
    expect(addonOn({ active_addons: { connection_access: false } }, "connection_access")).toBe(false);
    expect(addonOn({ active_addons: { connection_cameras: true } }, "connection_access")).toBe(false);
    expect(addonOn({ active_addons: null }, "connection_access")).toBe(false);
    expect(addonOn(null, "connection_access")).toBe(false);
  });
});

describe("HOA Connect's locks (off means off on the server too)", () => {
  const LOCK = { reason: "Paused by HOA Connect", locked_at: "2026-12-18" };

  it("gateOn reads the switch, the lock and the parent, as the dock does", () => {
    expect(gateOn({ modules: {} }, "documents")).toBe(true);
    expect(gateOn({ modules: { documents: false } }, "documents")).toBe(false);
    expect(gateOn({ modules: {}, feature_locks: { documents: LOCK } }, "documents")).toBe(false);
    expect(gateOn({ modules: { documents: true }, feature_locks: { documents: LOCK } }, "documents")).toBe(false);
    expect(gateOn({ modules: { ai: false } }, "ai_ask")).toBe(false);
    expect(gateOn(null, "documents")).toBe(false);
  });

  it("a locked module is a 404 even with its switch on, from the batched row", async () => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", modules: { documents: true }, feature_locks: { documents: LOCK } }] });
    const err = await requireModule(e, "org-1", "documents").catch((x) => x);
    expect(err).toMatchObject({ statusCode: 404, data: { reason: "module_off", module: "documents" } });
    expect(reads).toEqual([]);
  });

  it("a lock on reports closes them even though no switch can (every level's floor)", async () => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", modules: { finance_level: "records", financial_reports: false } }] });
    await expect(requireModule(e, "org-1", "financial_reports")).resolves.toBeUndefined();
    const locked = ev();
    rememberOrgGate(locked, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", modules: { finance_level: "records" }, feature_locks: { financial_reports: LOCK } }] });
    await expect(requireModule(locked, "org-1", "financial_reports")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("any-of passes while one key is open, and 404s when every key is locked", async () => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", modules: {}, feature_locks: { payments: LOCK } }] });
    await expect(requireAnyModule(e, "org-1", ["payments", "expenses"])).resolves.toBeUndefined();
    const all = ev();
    rememberOrgGate(all, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", modules: {}, feature_locks: { payments: LOCK, expenses: LOCK } }] });
    await expect(requireAnyModule(all, "org-1", ["payments", "expenses"])).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("requireAddon", () => {
  it("passes with the add-on on, from the batched row: no read of its own", async () => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", active_addons: { connection_access: true } }] });
    await expect(requireAddon(e, "org-1", "connection_access")).resolves.toBeUndefined();
    expect(reads).toEqual([]);
  });

  it("402 addon_required, naming the add-on, without it", async () => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", active_addons: { connection_access: true } }] });
    const err = await requireAddon(e, "org-1", "connection_cameras").catch((x) => x);
    expect(err).toMatchObject({ statusCode: 402, data: { reason: "addon_required", addon: "connection_cameras" } });
    expect(err.statusMessage).toContain("Cameras");
    expect(reads).toEqual([]);
  });

  it("402 when the community row is missing", async () => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [] });
    await expect(requireAddon(e, "org-1", "connection_access")).rejects.toMatchObject({ statusCode: 402 });
  });

  it("a route that did not batch it: one read, kept for the request", async () => {
    orgRow = { id: "org-1", active_addons: { connection_access: true }, modules: { security: false } };
    const e = ev();
    await requireAddon(e, "org-1", "connection_access");
    await expect(requireModule(e, "org-1", "security")).rejects.toMatchObject({ statusCode: 404 });
    expect(reads).toHaveLength(1);
  });

  it("each community has its own row", async () => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", active_addons: { connection_access: true } }] });
    orgRow = { id: "org-2", active_addons: {} };
    await expect(requireAddon(e, "org-2", "connection_access")).rejects.toMatchObject({ statusCode: 402 });
    expect(reads).toHaveLength(1);
  });
});

describe("requireAnyModule", () => {
  const keys = ["payments", "expenses", "funds"];
  const gated = (modules: unknown) => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", modules }] });
    return e;
  };

  it("passes while one of the keys is on", async () => {
    await expect(requireAnyModule(gated({ finance_level: "collect" }), "org-1", keys)).resolves.toBeUndefined();
  });

  it("404 module_off when every key is off, as at the Records level", async () => {
    await expect(requireAnyModule(gated({ finance_level: "records" }), "org-1", keys)).rejects.toMatchObject({
      statusCode: 404,
      data: { reason: "module_off" },
    });
  });
});

describe("requireModule", () => {
  it("passes when the module is on or never set", async () => {
    for (const modules of [null, {}, { security: true }]) {
      const e = ev();
      rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", modules }] });
      await expect(requireModule(e, "org-1", "security")).resolves.toBeUndefined();
    }
    expect(reads).toEqual([]);
  });

  it("404 module_off when turned off: the same 404 as anything missing", async () => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", modules: { security: false } }] });
    await expect(requireModule(e, "org-1", "security")).rejects.toMatchObject({
      statusCode: 404,
      statusMessage: "Not found",
      data: { reason: "module_off", module: "security" },
    });
  });

  it("404 when the community row is missing", async () => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [] });
    await expect(requireModule(e, "org-1", "security")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("requireModule at each finance level (docs/spec-finance-levels.md §4)", () => {
  const at = async (modules: unknown, key: string) => {
    const e = ev();
    rememberOrgGate(e, "org-1", { [ORG_GATE_KEY]: [{ id: "org-1", modules }] });
    return requireModule(e, "org-1", key).then(() => 200, (x) => x.statusCode);
  };

  it("funds: 404 at Collect and when unset, 200 at Track, 404 at Track with the toggle off", async () => {
    expect(await at({ finance_level: "collect" }, "funds")).toBe(404);
    expect(await at({}, "funds")).toBe(404);
    expect(await at({ finance_level: "track" }, "funds")).toBe(200);
    expect(await at({ finance_level: "track", funds: false }, "funds")).toBe(404);
  });

  it("payments: 404 at Records, 200 at Collect and when unset", async () => {
    expect(await at({ finance_level: "records" }, "payments")).toBe(404);
    expect(await at({ finance_level: "collect" }, "payments")).toBe(200);
    expect(await at(null, "payments")).toBe(200);
  });

  it("a non-finance key follows the plain toggle at every level", async () => {
    expect(await at({ finance_level: "records" }, "security")).toBe(200);
    expect(moduleOn({ finance_level: "records", security: false }, "security")).toBe(false);
  });
});
