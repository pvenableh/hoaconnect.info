/** Who is told about a contract, and what an admin may say about it. Made-up data. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { stubMoney } from "./__fixtures__/money-env";
import { matches } from "./support/memory-directus";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (_c: string, f: readonly string[]) => (state.ready ? [...f] : f.filter((x) => !["renewal", "also_tell"].includes(x))) };
});
vi.mock("#core/server/utils/private-uploads", () => ({ storeRecordUpload: vi.fn() }));
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: vi.fn() }));

const V = uuid(8001);
const K = uuid(8101);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const lift = () => ({ id: K, organization: ORG, vendor: V as unknown, kind: "contract", title: "Maintenance", outcome: "accepted", ends_on: inDays(100), renewal: "renews", renews_months: 12, notice_by_days: 90, notice_from_days: 120, handled_term: null, handled_as: null, also_tell: null });
const db = (): Db => ({ ...seed(), hoa_vendors: [{ id: V, organization: ORG, company: "Lift Co", status: "active" }], hoa_projects: [], vendor_records: [lift()] });
const state: { who: Who; db: Db; ready: boolean } = { who: PERSONAS.admin, db: db(), ready: true };
let alerts: typeof import("#core/server/utils/contract-alerts");
let history: typeof import("#core/server/utils/vendor-history");

beforeAll(async () => {
  stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!state.who.admin) throw Object.assign(new Error("no"), { statusCode: 403 });
    return { userId: state.who.userId };
  });
  vi.stubGlobal("requireModule", async () => undefined);
  alerts = await import("#core/server/utils/contract-alerts");
  history = await import("#core/server/utils/vendor-history");
});
beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  state.ready = true;
});
const e = () => ev({});
const row = () => state.db.vendor_records![0]!;

describe("who is told", () => {
  const ROLE = { admin: "role-admin", manager: "role-pm" };
  const term = { status: "published", term_start: "2026-01-01", term_end: null };
  const members = [
    { user: "admin", role: ROLE.admin },
    { user: "seat", role: null, board_member_terms: [term] },
    { user: "was-seat", role: null, board_member_terms: [{ ...term, term_end: "2026-02-01" }] },
    { user: "manager", role: { id: ROLE.manager } },
    { user: "worker", role: null },
    { user: "owner", role: null },
  ].map((m) => ({ organization: ORG, status: "active", ...m }));
  const reader = (modules: unknown, rows: any[]) => {
    const vendor = { id: V, company: "Lift Co", status: "active" };
    const tables: Record<string, any[]> = { vendor_records: rows.map((r) => ({ ...r, vendor: r.vendor === V ? vendor : r.vendor })), hoa_organizations: [{ id: ORG, modules, feature_locks: null }], hoa_members: [...members, { organization: ORG, status: "inactive", user: "gone", role: ROLE.admin }, { organization: OTHER, status: "active", user: "elsewhere", role: ROLE.admin }] };
    return async (c: string, q: any) => tables[c]!.filter((r) => matches(r, q.filter)) as any[];
  };
  const read = async (rows: any[], modules: unknown = {}) => {
    vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: ROLE.admin, directusRolePropertyManager: ROLE.manager } }));
    return alerts.readContracts(reader(modules, rows), ORG, new Date("2026-10-06T15:00:00Z"));
  };

  it("admins and current seats in full; managers, its project and the person named, briefly; nobody who left", async () => {
    const project = { assigned_to: [{ directus_users_id: "worker" }, { directus_users_id: "gone" }, { directus_users_id: "seat" }] };
    const [c] = await read([{ ...lift(), also_tell: "elsewhere", project }]);
    expect(c!.readerUserIds.sort()).toEqual(["admin", "seat"]);
    expect(c!.otherUserIds.sort()).toEqual(["manager", "worker"]);
    expect((await read([{ ...lift(), also_tell: "owner" }]))[0]!.otherUserIds.sort()).toEqual(["manager", "owner"]);
  });
  it("leaves out proposals, ones turned down, other communities, vendors no longer used, and a community with vendors off", async () => {
    const no = [{ kind: "proposal" }, { outcome: "declined" }, { organization: OTHER }, { ends_on: null }, { vendor: { id: V, status: "archived" } }].map((o) => ({ ...lift(), ...o }));
    expect(await read(no)).toEqual([]);
    expect(await read([lift()], { vendors: false })).toEqual([]);
  });
});

describe("the home card", () => {
  it("is for admins and board seats, and is empty before the schema is there", async () => {
    expect((await alerts.contractsDue(e(), ORG)).contracts).toMatchObject([{ vendor: "Lift Co", stage: "closing", due: inDays(10) }]);
    state.who = { ...PERSONAS.board, office: "treasurer" } as Who;
    expect((await alerts.contractsDue(e(), ORG)).contracts).toHaveLength(1);
    state.who = PERSONAS.owner;
    await expect(alerts.contractsDue(e(), ORG)).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.admin;
    state.ready = false;
    expect(await alerts.contractsDue(e(), ORG)).toEqual({ contracts: [], endingVendors: [] });
  });
});

describe("what was decided", () => {
  it("is kept for this term with who said so, and taken back", async () => {
    await history.setContractHandled(e(), ORG, V, K, "notice");
    expect(row()).toMatchObject({ handled_term: inDays(100), handled_as: "notice", handled_by: PERSONAS.admin.userId });
    await history.setContractHandled(e(), ORG, V, K, null);
    expect(row()).toMatchObject({ handled_term: null, handled_as: null, handled_by: null });
  });
  it("is an admin's to say, in this community, and fits the contract", async () => {
    await expect(history.setContractHandled(e(), ORG, V, K, "done")).rejects.toMatchObject({ statusCode: 400 });
    await expect(history.setContractHandled(e(), OTHER, V, K, "kept")).rejects.toMatchObject({ statusCode: 404 });
    state.who = { ...PERSONAS.board, office: "treasurer" } as Who;
    await expect(history.setContractHandled(e(), ORG, V, K, "kept")).rejects.toMatchObject({ statusCode: 403 });
  });
  const form = (over: Record<string, unknown> = {}) => ({ recordId: K, kind: "contract", title: "Maintenance", outcome: "accepted", endsOn: inDays(100), renewal: "renews", renewsMonths: "12", noticeByDays: "90", noticeFromDays: "120", ...over });
  it("stays when other details change, and goes when the term does", async () => {
    await history.setContractHandled(e(), ORG, V, K, "kept");
    await history.saveRecord(e(), ORG, V, form({ title: "Elevator" }), undefined);
    expect(row()).toMatchObject({ title: "Elevator", handled_as: "kept", renews_months: 12, notice_by_days: 90 });
    await history.saveRecord(e(), ORG, V, form({ endsOn: inDays(130) }), undefined);
    expect(row().handled_as).toBeNull();
  });
  it("refuses terms that cannot be worked out, and a person from elsewhere", async () => {
    await expect(history.saveRecord(e(), ORG, V, form({ noticeByDays: "soon" }), undefined)).rejects.toMatchObject({ statusCode: 400 });
    await expect(history.saveRecord(e(), ORG, V, form({ noticeFromDays: "30" }), undefined)).rejects.toMatchObject({ statusCode: 400 });
    await expect(history.saveRecord(e(), ORG, V, form({ alsoTell: uuid(9999) }), undefined)).rejects.toMatchObject({ statusCode: 400 });
  });
  it("before the schema is there, a contract saves as it did", async () => {
    state.ready = false;
    await history.saveRecord(e(), ORG, V, { kind: "contract", title: "New", renewal: "renews" }, undefined);
    expect(Object.keys(state.db.vendor_records!.at(-1)!)).not.toContain("renewal");
  });
});
