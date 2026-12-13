/**
 * Several homes at once and a fine from a violation (docs/spec-payments-desk.md
 * §6.1, §6.2) against the fake Directus:
 *
 *   POST /api/org/money/charges/bulk   preview = write; a replay makes nothing
 *   GET  /api/org/money/fines          the request's fines and whether to offer Add
 *   POST /api/org/money/fines          who is billed, the notice tick, the grants
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
// payment-notify imports notifyUsers by path, so the global stub doesn't reach it.
const told: any[] = [];
vi.mock("#core/server/utils/notify", () => ({ notifyUsers: async (o: any) => void told.push(o) }));

const UNIT = { one: uuid(701), two: uuid(702), empty: uuid(703) };
const FUND = uuid(710);
const REQ = { violation: uuid(720), noHome: uuid(721), repair: uuid(722) };
const DIRECTOR = { userId: uuid(741), memberId: uuid(742) };
const WHO = {
  admin: PERSONAS.admin,
  treasurer: { ...PERSONAS.board, office: "treasurer" } as Who,
  director: { ...DIRECTOR, office: "director" } as Who,
  owner: PERSONAS.owner,
  manager: PERSONAS.manager,
};

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : { ...m, member_type: "owner" })),
      { id: PERSONAS.manager.memberId, organization: ORG, user: PERSONAS.manager.userId, first_name: "Max", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: { violations: true, billing: true } },
      { id: DIRECTOR.memberId, organization: ORG, user: DIRECTOR.userId, first_name: "Dee", last_name: "Diaz", status: "active" },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(743), hoa_member: DIRECTOR.memberId, title: "director", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    hoa_units: [
      { id: UNIT.one, organization: ORG, unit_number: "1", status: "published" },
      { id: UNIT.two, organization: ORG, unit_number: "2", status: "published" },
      { id: UNIT.empty, organization: ORG, unit_number: "3", status: "published" },
    ],
    hoa_member_units: [
      { id: uuid(731), member_id: ID.memberBob, unit_id: UNIT.one, is_primary_unit: true },
      { id: uuid(732), member_id: ID.memberAnn, unit_id: UNIT.two, is_primary_unit: true },
    ],
    finance_funds: [{ id: FUND, organization: ORG, name: "Operating", kind: "operating", status: "published" }],
    hoa_requests: [
      { id: REQ.violation, organization: ORG, type: "violation", title: "Trash cans out", unit: UNIT.one, member: ID.memberAnn },
      { id: REQ.noHome, organization: ORG, type: "violation", title: "Noise", unit: null, member: null },
      { id: REQ.repair, organization: ORG, type: "maintenance", title: "Leak", unit: UNIT.one, member: ID.memberBob },
    ],
    payment_requests: [],
    payment_methods: [],
    hoa_comments: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};
const ROUTES = {
  bulk: "#core/server/api/org/money/charges/bulk.post",
  fines: "#core/server/api/org/money/fines/index.get",
  fine: "#core/server/api/org/money/fines/index.post",
};

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("fundsOnFor", async () => true);
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { appUrl: "https://app.test" } }));
  for (const path of ["#core/server/utils/funds"]) {
    for (const [k, v] of Object.entries(await import(/* @vite-ignore */ path))) vi.stubGlobal(k, v);
  }
  for (const [k, path] of Object.entries(ROUTES)) h[k] = (await import(/* @vite-ignore */ path)).default;
});

beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  fake.reset();
  told.length = 0;
});

const charges = () => state.db.payment_requests!;
const RUN = uuid(740);
const bulk = (extra: Record<string, unknown> = {}) =>
  h.bulk!(ev({ body: { orgId: ORG, runKey: RUN, units: "all", charge: { request_type: "assessment", title: "Roof", amount: 120, due_date: "2099-03-01" }, ...extra } }));
const fine = (extra: Record<string, unknown> = {}) =>
  h.fine!(ev({ body: { orgId: ORG, requestId: REQ.violation, clientKey: "key-00000001", amount: 75, title: "Fine: Trash cans out", due_date: "2099-03-01", noticeGiven: true, ...extra } }));

describe("POST charges/bulk", () => {
  it("previews the drafts and writes nothing", async () => {
    const res = await bulk({ preview: true });
    expect(res).toMatchObject({ count: 2, homes: 2, totalCents: 24000, skipped: ["3"] });
    expect(res.drafts.map((d: any) => [d.unit, d.member, d.cents])).toEqual([["1", "Bob Diaz", 12000], ["2", "Ann Lee", 12000]]);
    expect(charges()).toHaveLength(0);
    expect(told).toHaveLength(0);
  });

  it("writes what the preview said, tells each owner once, and a replay makes nothing", async () => {
    const res = await bulk();
    expect(res).toMatchObject({ created: 2, replayed: false, totalCents: 24000 });
    expect(charges().map((c) => [c.unit, c.member, c.amount, c.source, c.source_id])).toEqual([
      [UNIT.one, ID.memberBob, 120, "bulk", RUN],
      [UNIT.two, ID.memberAnn, 120, "bulk", RUN],
    ]);
    expect(told).toHaveLength(2);
    expect(await bulk()).toMatchObject({ created: 0, replayed: true });
    expect(charges()).toHaveLength(2);
    expect(told).toHaveLength(2);
  });

  it("only the homes picked; a home of another community is refused", async () => {
    await bulk({ units: [UNIT.two] });
    expect(charges().map((c) => c.unit)).toEqual([UNIT.two]);
    await expect(bulk({ units: [uuid(999)] })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("is the Treasurer's and an admin's, not a director's", async () => {
    state.who = WHO.director;
    await expect(bulk()).rejects.toMatchObject({ statusCode: 403 });
    expect(charges()).toHaveLength(0);
  });
});

describe("fines", () => {
  it("bills the home's owner when the request's member doesn't own it", async () => {
    await fine();
    expect(charges()).toHaveLength(1);
    expect(charges()[0]).toMatchObject({ request_type: "fine", source: "violation", source_id: REQ.violation, unit: UNIT.one, member: ID.memberBob, amount: 75 });
    expect(charges()[0]!.metadata.notice_given_at).toBeTruthy();
    expect(state.db.hoa_comments![0]).toMatchObject({ target_id: REQ.violation, is_internal: true });
    expect(told).toHaveLength(1);
  });

  it("a replay makes no second fine", async () => {
    await fine();
    expect(await fine()).toMatchObject({ replayed: true });
    expect(charges()).toHaveLength(1);
  });

  it("needs the notice tick, a home and a violation", async () => {
    await expect(fine({ noticeGiven: false })).rejects.toMatchObject({ statusCode: 400 });
    await expect(fine({ requestId: REQ.noHome })).rejects.toMatchObject({ statusCode: 422 });
    await expect(fine({ requestId: REQ.repair })).rejects.toMatchObject({ statusCode: 404 });
    expect(charges()).toHaveLength(0);
  });

  it("a manager needs both violations and billing", async () => {
    for (const who of [WHO.director, WHO.owner]) {
      state.who = who;
      await expect(fine()).rejects.toMatchObject({ statusCode: 403 });
    }
    state.who = WHO.manager;
    const row = state.db.hoa_members!.find((m) => m.id === PERSONAS.manager.memberId)!;
    for (const grants of [{ violations: true }, { billing: true }]) {
      row.manager_permissions = grants;
      await expect(fine()).rejects.toMatchObject({ statusCode: 403 });
    }
    row.manager_permissions = { violations: true, billing: true };
    await fine();
    expect(charges()).toHaveLength(1);
  });

  it("lists the request's fines for who may read money", async () => {
    await fine();
    state.who = WHO.director;
    const res = await h.fines!(ev({ query: { orgId: ORG, requestId: REQ.violation } }));
    expect(res).toMatchObject({ canAdd: false, hasHome: true, quickbooksLeads: false });
    expect(res.fines).toHaveLength(1);
    state.who = WHO.owner;
    await expect(h.fines!(ev({ query: { orgId: ORG, requestId: REQ.violation } }))).rejects.toMatchObject({ statusCode: 403 });
  });
});
