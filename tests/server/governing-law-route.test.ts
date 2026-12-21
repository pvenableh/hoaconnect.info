/**
 * GET/PATCH /api/org/settings/governing-law (docs/spec-fund-routing.md §3, 6.1b):
 * admin only, one call writes the law and the fields it implies, one audit line
 * per change, and the late-fee suggestion is recorded as shown, never applied.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ORG, PERSONAS, ev, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { fieldsToPicker, lawLabel, presetSuggestionFor } from "#core/shared/law/governing-law";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", () => ({ liveFieldsOf: (_c: string, f: readonly string[]) => [...f] }));

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let patch: (e: any) => Promise<any>;
let get: (e: any) => Promise<any>;
const audit: any[] = [];

const org = () => state.db.hoa_organizations![0]!;
const call = (body: Record<string, unknown>) => patch(ev({ body: { orgId: ORG, ...body } }));
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);

beforeAll(async () => {
  fake = stubGlobals(state);
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!state.who.admin) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: state.who.userId };
  });
  vi.stubGlobal("writeAuditEntry", async (entry: any) => void audit.push(entry));
  vi.stubGlobal("ledgerActorFor", async () => ({ userId: state.who.userId, name: "Ada Min", email: "ada@example.test" }));
  patch = (await import("#core/server/api/org/settings/governing-law.patch")).default;
  get = (await import("#core/server/api/org/settings/governing-law.get")).default;
});

beforeEach(() => {
  state.db = seed();
  state.who = PERSONAS.admin;
  audit.length = 0;
  fake.reset();
});

describe("PATCH /api/org/settings/governing-law", () => {
  it("is for admins only, on both routes", async () => {
    for (const who of [PERSONAS.board, PERSONAS.owner]) {
      state.who = who;
      expect(await status(call({ state: "FL", kind: "condominium" }))).toBe(403);
      expect(await status(get(ev({ query: { orgId: ORG } })))).toBe(403);
    }
    expect(writes()).toHaveLength(0);
  });

  it("with PAYMENT_OPTIONS off, leaves the payment order alone", async () => {
    await call({ state: "fl", kind: "condominium" });
    expect(writes()[0]!.data).not.toHaveProperty("allocation_order");
  });

  it("writes the law, state, kind and statute in one call, with one audit line", async () => {
    process.env.PAYMENT_OPTIONS = "1";
    const r = await call({ state: "fl", kind: "condominium" }).finally(() => delete process.env.PAYMENT_OPTIONS);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.data).toEqual({
      state: "FL",
      regime: "condominium",
      allocation_order: "interest_first",
      governing_law: "fl_718",
      governing_statute: "Fla. Stat. ch. 718",
      governing_law_detail: { set_at: expect.any(String), set_by: state.who.userId },
    });
    expect(r.governing_law).toBe("fl_718");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      event_type: "governing_law_changed",
      visibility: "board",
      summary: "Law followed set to Florida · Condominium (Chapter 718) by Ada Min (was Not set).",
    });
  });

  it("reads back as the same picker and label (picker → fields → picker)", async () => {
    for (const [state_, kind, label] of [
      ["FL", "condominium", "Florida · Condominium (Chapter 718)"],
      ["FL", "hoa", "Florida · Homeowners' association (Chapter 720)"],
      ["FL", "coop", "Florida · Cooperative (Chapter 719)"],
      ["GA", "hoa", "Georgia · Homeowners' association"],
    ] as const) {
      await call({ state: state_, kind, ...(kind === "hoa" && state_ === "FL" ? { turnedOver: false } : {}) });
      const fields = await get(ev({ query: { orgId: ORG } }));
      expect(fieldsToPicker(fields)).toEqual({ state: state_, kind, turnedOver: kind === "hoa" && state_ === "FL" ? false : null });
      expect(lawLabel(fields.governing_law, fields)).toBe(label);
    }
  });

  it("refuses an unknown state or kind, writing nothing", async () => {
    await expect(call({ state: "ZZ", kind: "condominium" })).rejects.toMatchObject({ statusCode: 422, data: { reason: "unknown_state" } });
    await expect(call({ state: "Florida", kind: "hoa" })).rejects.toMatchObject({ statusCode: 422 });
    await expect(call({ state: "FL", kind: "castle" })).rejects.toMatchObject({ statusCode: 422, data: { reason: "unknown_kind" } });
    expect(await status(call({ state: "FL" }))).toBe(400);
    expect(writes()).toHaveLength(0);
    expect(audit).toHaveLength(0);
  });

  it("keeps a statute typed by the documents import", async () => {
    org().governing_statute = "Fla. Stat. ch. 718, as amended";
    await call({ state: "FL", kind: "condominium" });
    expect(writes()[0]!.data).not.toHaveProperty("governing_statute");
  });

  it("writes and records nothing when nothing changes", async () => {
    await call({ state: "FL", kind: "hoa", turnedOver: true });
    fake.reset();
    audit.length = 0;
    await call({ state: "FL", kind: "hoa" });
    expect(writes()).toHaveLength(0);
    expect(audit).toHaveLength(0);
  });

  it("the demo is read only", async () => {
    org().is_demo = true;
    expect(await status(call({ state: "FL", kind: "condominium" }))).toBe(403);
    expect(writes()).toHaveLength(0);
  });
});

describe("the late-fee suggestion", () => {
  const suggested = async () => presetSuggestionFor({ ...(await get(ev({ query: { orgId: ORG } }))), collection_rules_preset: org().collection_rules_preset as string | null });

  it("is offered once per law and applies nothing", async () => {
    await call({ state: "FL", kind: "condominium" });
    expect(await suggested()).toBe("fl_condo");
    fake.reset();
    audit.length = 0;
    await call({ suggestionSeen: "fl_718" });
    // Only the record that it was shown: no late-fee field, no preset, no audit line.
    expect(writes()).toHaveLength(1);
    expect(Object.keys(writes()[0]!.data)).toEqual(["governing_law_detail"]);
    expect(audit).toHaveLength(0);
    expect(await suggested()).toBeNull();
    fake.reset();
    await call({ suggestionSeen: "fl_718" });
    expect(writes()).toHaveLength(0);
  });

  it("another law offers its own, and going back does not offer the first again", async () => {
    await call({ state: "FL", kind: "condominium" });
    await call({ suggestionSeen: "fl_718" });
    await call({ state: "FL", kind: "hoa" });
    expect(await suggested()).toBe("fl_hoa");
    await call({ suggestionSeen: "fl_720" });
    await call({ state: "FL", kind: "condominium" });
    expect(await suggested()).toBeNull();
  });

  it("is not recorded for a law the community does not follow, or one with no preset", async () => {
    await call({ state: "GA", kind: "hoa" });
    fake.reset();
    await call({ suggestionSeen: "other" });
    await call({ suggestionSeen: "fl_718" });
    expect(writes()).toHaveLength(0);
  });
});
