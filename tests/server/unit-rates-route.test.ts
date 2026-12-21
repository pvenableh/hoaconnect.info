/**
 * PATCH and GET /api/org/money/unit-rates (docs/spec-payments-desk.md §4.4):
 * admin or the Treasurer writes each home's monthly dues in one batch; another
 * community's home, QuickBooks leading and a resident are refused; every board
 * seat reads.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const U = { a: uuid(911), b: uuid(912), theirs: uuid(913) };
const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let patch: (e: any) => Promise<any>;
let get: (e: any) => Promise<any>;

const db = (): Db => ({
  ...seed(),
  hoa_units: [
    { id: U.a, organization: ORG, unit_number: "2", dues_rate: "300.00" },
    { id: U.b, organization: ORG, unit_number: "10", dues_rate: null },
    { id: U.theirs, organization: OTHER, unit_number: "1", dues_rate: null },
  ],
  quickbooks_links: [],
});
const save = (rates: unknown, orgId = ORG) => patch(ev({ body: { orgId, rates } }));
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));
const rate = (id: string) => state.db.hoa_units!.find((u) => u.id === id)!.dues_rate;

beforeAll(async () => {
  fake = stubGlobals(state);
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  vi.stubGlobal("requireModule", async () => undefined);
  const approvals = await import("#core/server/utils/money-approvals");
  vi.stubGlobal("orgMembersSpec", approvals.orgMembersSpec);
  vi.stubGlobal("seatsOfMembers", approvals.seatsOfMembers);
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("requireMoneyBillFrom", access.requireMoneyBillFrom);
  vi.stubGlobal("requireMoneyReadFrom", access.requireMoneyReadFrom);
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    const out: Record<string, any[]> = {};
    for (const [key, spec] of Object.entries(specs)) {
      out[key] = await (globalThis as any).getTypedDirectus().request({ op: "readItems", collection: spec.collection, query: { filter: spec.filter, fields: spec.fields } });
    }
    return out;
  });
  patch = (await import("#core/server/api/org/money/unit-rates.patch")).default;
  get = (await import("#core/server/api/org/money/unit-rates.get")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.board; // the Treasurer in the seed
  fake.reset();
});

describe("PATCH /api/org/money/unit-rates", () => {
  it("writes each home's amount in one batch, clearing with null", async () => {
    await expect(save([{ unitId: U.a, dues_rate: null }, { unitId: U.b, dues_rate: 412.5 }])).resolves.toEqual({ updated: 2, date_updated: null });
    expect([rate(U.a), rate(U.b)]).toEqual([null, 412.5]);
    // One batch for the homes, then the note of who saved (hoa_presence: updated, or made when there is none).
    expect(writes().map((c) => [c.op, c.collection])).toEqual([["updateItemsBatch", "hoa_units"], ["updateItems", "hoa_presence"], ["createItems", "hoa_presence"]]);
  });

  it("refuses a resident, another community's home, a negative and part cents", async () => {
    state.who = PERSONAS.owner;
    await expect(save([{ unitId: U.a, dues_rate: 1 }])).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.board;
    await expect(save([{ unitId: U.theirs, dues_rate: 1 }])).rejects.toMatchObject({ statusCode: 400 });
    await expect(save([{ unitId: U.a, dues_rate: -1 }])).rejects.toMatchObject({ statusCode: 400 });
    await expect(save([{ unitId: U.a, dues_rate: 1.005 }])).rejects.toMatchObject({ statusCode: 400 });
    expect(writes()).toHaveLength(0);
  });

  it("refuses the Secretary and a director: rates are billing", async () => {
    for (const office of ["secretary", "director"]) {
      state.db.hoa_board_members![0]!.title = office;
      state.who = { ...PERSONAS.board, office };
      await expect(save([{ unitId: U.a, dues_rate: 1 }]), office).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(writes()).toHaveLength(0);
  });

  it("refuses while QuickBooks leads", async () => {
    state.db.quickbooks_links!.push({ id: "q", organization: ORG, mode: "quickbooks_leads", status: "connected" });
    await expect(save([{ unitId: U.a, dues_rate: 1 }])).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("the save check (docs/spec-presence.md §3)", () => {
  it("a home changed since the sheet opened answers 409 changed and writes nothing", async () => {
    state.db.hoa_units![0]!.date_updated = "2026-12-10T12:00:00.000Z";
    await expect(save([{ unitId: U.a, dues_rate: 350, expect: { date_updated: "2026-12-01T00:00:00.000Z" } }])).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "changed", at: "2026-12-10T12:00:00.000Z" },
    });
    expect(writes()).toHaveLength(0);
    expect(rate(U.a)).toBe("300.00");
  });

  it("the stamp it loaded saves, and answers the home's stamp", async () => {
    state.db.hoa_units![0]!.date_updated = "2026-12-10T12:00:00.000Z";
    await expect(save([{ unitId: U.a, dues_rate: 350, expect: { date_updated: "2026-12-10T12:00:00.000Z" } }])).resolves.toEqual({
      updated: 1,
      date_updated: "2026-12-10T12:00:00.000Z",
    });
    expect(rate(U.a)).toBe(350);
  });
});

describe("GET /api/org/money/unit-rates", () => {
  const read = () => get({ ...ev({ body: {} }), __query: { orgId: ORG, unitId: U.a } });

  it("lets a board seat read, and says only an admin or the Treasurer may edit", async () => {
    await expect(read()).resolves.toEqual({ dues_rate: 300, canEdit: true, date_updated: null });
    state.db.hoa_board_members![0]!.title = "president";
    await expect(read()).resolves.toEqual({ dues_rate: 300, canEdit: false, date_updated: null });
    state.who = PERSONAS.owner;
    await expect(read()).rejects.toMatchObject({ statusCode: 403 });
  });
});
