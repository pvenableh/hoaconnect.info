/**
 * Florida's fund rules at the routes (docs/plan-payment-options.md §3.7), for a
 * 718 and a 720 community: the vote on reserve money, SIRS, tags, and the
 * special assessment's close-out. The rules themselves are
 * tests/shared/funds-florida.test.ts.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const F = { op: uuid(701), res: uuid(702), sirs: uuid(703), sa: uuid(704) };

function db(law: string): Db {
  const base = seed();
  const fund = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, status: "active", owner_visible: true, opening_balance: "0.00", ...extra });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, governing_law: law, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" } } : o
    ),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    finance_funds: [
      fund(F.op, { name: "Operating", kind: "operating", sort: 0 }),
      fund(F.res, { name: "Reserve", kind: "reserve", sort: 1 }),
      fund(F.sirs, { name: "Structural", kind: "reserve", sort: 2, sirs: true }),
      fund(F.sa, { name: "Roof", kind: "special_assessment", sort: 3, purpose: "Roof", opening_balance: "90.00" }),
    ],
    fund_transfers: [],
    money_approvals: [],
    money_approval_decisions: [],
    payment_allocations: [],
    payment_expenses: [],
    payment_transactions: [],
    payment_requests: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db("fl_718") };
const h: Record<string, (e: any) => Promise<any>> = {};
const ROUTES = {
  propose: "#core/server/api/org/funds/transfers/index.post",
  patch: "#core/server/api/org/funds/[id].patch",
  closeOut: "#core/server/api/org/funds/close-out.post",
  rules: "#core/server/api/org/funds/rules.get",
  done: "#core/server/api/org/funds/transfers/[id]/done.post",
  void: "#core/server/api/org/funds/transfers/[id]/void.post",
};
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const propose = (over: Record<string, unknown> = {}) =>
  h.propose!(ev({ body: { orgId: ORG, transfer: { from_fund: F.res, to_fund: F.op, amount: 10, reason: "Cover", ...over } } }));
const patch = (id: string, fund: Record<string, unknown>) => h.patch!(ev({ params: { id }, body: { orgId: ORG, fund } }));
const closeOut = () => h.closeOut!(ev({ body: { orgId: ORG, fundId: F.sa, kind: "credit", decided_on: "2026-12-01" } }));
const vote = { held_on: "2026-12-01", result: "31 of 40 in favor" };
const done = (id: string) => h.done!(ev({ params: { id }, body: { orgId: ORG } }));
const voided = (id: string) => h.void!(ev({ params: { id }, body: { orgId: ORG } }));
const transfer = (id: string, extra: Record<string, unknown>) => ({
  id, organization: ORG, amount: "10.00", reason: "Cover", status: "approved", kind: "fund_move", proposed_by: PERSONAS.board.userId, date_created: "2026-11-01T00:00:00Z", ...extra,
});

beforeAll(async () => {
  const fake = stubGlobals(state);
  await stubMoney(state);
  const funds = await import("#core/server/utils/funds");
  for (const [k, v] of Object.entries(funds)) vi.stubGlobal(k, v);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  const addons = await import("#core/server/utils/addons");
  for (const k of ["orgGateSpecs", "rememberOrgGate"] as const) vi.stubGlobal(k, addons[k]);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireAdminAccess", async () => ({ userId: PERSONAS.admin.userId, isAdmin: true }));
  vi.stubGlobal("isDemoOrg", async () => false);
  vi.stubGlobal("requireOurs", async () => undefined);
  for (const [k, path] of Object.entries(ROUTES)) h[k] = (await import(/* @vite-ignore */ path)).default;
  fake.reset();
});

beforeEach(() => {
  process.env.PAYMENT_OPTIONS = "1";
  state.who = PERSONAS.admin;
});
afterEach(() => {
  delete process.env.PAYMENT_OPTIONS;
});

describe.each(["fl_718", "fl_720"])("a %s community", (law) => {
  beforeEach(() => {
    state.db = db(law);
  });

  it("refuses reserve money without the vote, and keeps the vote with the transfer", async () => {
    expect(await status(propose())).toBe(422);
    expect(state.db.fund_transfers).toHaveLength(0);
    expect(await status(propose({ vote }))).toBe(200);
    expect(state.db.fund_transfers![0]).toMatchObject({ vote: { held_on: "2026-12-01", result: "31 of 40 in favor" } });
  });

  it(`SIRS money: ${law === "fl_718" ? "refused even with a vote" : "no such rule"}`, async () => {
    expect(await status(propose({ from_fund: F.sirs, vote }))).toBe(law === "fl_718" ? 422 : 200);
  });

  it(`closing a funded assessment: ${law === "fl_718" ? "needs its close-out first" : "needs none"}`, async () => {
    if (law === "fl_718") {
      expect(await status(patch(F.sa, { status: "closed" }))).toBe(409);
      expect(await status(patch(F.sa, { purpose: null }))).toBe(409);
      expect(await closeOut()).toMatchObject({ close_out: { kind: "credit", cents: 9000 } });
      expect(await status(closeOut())).toBe(409);
    }
    expect(await status(patch(F.sa, { status: "closed" }))).toBe(200);
  });

  it("tags reserves only; SIRS only under 718", async () => {
    expect(await status(patch(F.res, { shares_operating_account: true }))).toBe(200);
    expect(await status(patch(F.op, { shares_operating_account: true }))).toBe(400);
    expect(await status(patch(F.res, { sirs: true }))).toBe(law === "fl_718" ? 200 : 400);
    expect(await h.rules!(ev({ query: { orgId: ORG } }))).toMatchObject({ on: true, law });
  });
});

describe("before money counts (review of track T)", () => {
  beforeEach(() => {
    state.db = db("fl_718");
  });

  it("a reserve transfer proposed before the rules applied, with no vote, is not recorded done", async () => {
    const id = uuid(801);
    state.db.fund_transfers = [transfer(id, { from_fund: F.res, to_fund: F.op })];
    await expect(done(id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "vote_required" } });
    expect(state.db.fund_transfers![0]!.status).toBe("approved");
    state.db.fund_transfers = [transfer(id, { from_fund: F.res, to_fund: F.op, vote })];
    expect(await status(done(id))).toBe(200);
    expect(state.db.fund_transfers![0]!.status).toBe("done");
  });

  it("SIRS money tagged after the proposal is not recorded done, vote or no vote", async () => {
    const id = uuid(802);
    state.db.fund_transfers = [transfer(id, { from_fund: F.sirs, to_fund: F.op, vote })];
    await expect(done(id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "sirs_reserve" } });
  });

  it("an approved transfer the rules refuse can be withdrawn, and its approval keeps its decision; one they allow cannot", async () => {
    const [id, fine, approval] = [uuid(807), uuid(808), uuid(809)];
    state.db.money_approvals = [{ id: approval, organization: ORG, kind: "transfer", transfer: id, state: "approved", round: 1, requested_by: PERSONAS.board.userId }];
    state.db.fund_transfers = [
      transfer(id, { from_fund: F.sirs, to_fund: F.op, vote, approval }),
      transfer(fine, { from_fund: F.res, to_fund: F.op, vote }),
    ];
    expect(await voided(id)).toEqual({ voided: true });
    expect(state.db.fund_transfers![0]!.status).toBe("void");
    expect(state.db.money_approvals![0]!.state).toBe("approved");
    expect(await status(done(id))).toBe(409);
    expect(await status(voided(id))).toBe(409);
    expect(await status(voided(fine))).toBe(409);
    expect(state.db.fund_transfers![1]!.status).toBe("approved");
  });

  it("recorded done twice at once counts once", async () => {
    const id = uuid(810);
    state.db.fund_transfers = [transfer(id, { from_fund: F.op, to_fund: F.res })];
    expect((await Promise.all([status(done(id)), status(done(id))])).sort()).toEqual([200, 409]);
  });

  it("two repayments proposed at once never repay past the loan when recorded done", async () => {
    const loan = uuid(803);
    const [a, b] = [uuid(804), uuid(805)];
    state.db.fund_transfers = [
      transfer(loan, { from_fund: F.op, to_fund: F.sa, amount: "50.00", status: "done", date: "2026-11-02", is_loan: true, repay_by: "2027-06-30" }),
      transfer(a, { from_fund: F.sa, to_fund: F.op, amount: "30.00", repays: loan }),
      transfer(b, { from_fund: F.sa, to_fund: F.op, amount: "30.00", repays: loan }),
    ];
    expect(await status(done(a))).toBe(200);
    await expect(done(b)).rejects.toMatchObject({ statusCode: 409, data: { reason: "repays_too_much" } });
    expect(state.db.fund_transfers!.find((t) => t.id === b)!.status).toBe("approved");
  });

  it("the same bank move proposed twice (a line's button, two tabs) is refused the second time", async () => {
    const move = { from_fund: F.op, to_fund: F.res, kind: "bank_move", amount: 15.07 };
    expect(await status(propose(move))).toBe(200);
    await expect(propose(move)).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_proposed" } });
    expect(await status(propose({ ...move, amount: 4.93 }))).toBe(200);
    expect(state.db.fund_transfers).toHaveLength(2);
  });
});

it("with the flag off nothing changes: no vote asked, and the new fields are refused", async () => {
  state.db = db("fl_718");
  delete process.env.PAYMENT_OPTIONS;
  expect(await status(propose())).toBe(200);
  expect(await status(propose({ vote }))).toBe(503);
  expect(await status(patch(F.res, { sirs: true }))).toBe(503);
  expect(await status(closeOut())).toBe(503);
  // An approved reserve transfer with no vote is recorded done as today.
  const id = uuid(806);
  state.db.fund_transfers = [transfer(id, { from_fund: F.res, to_fund: F.op })];
  expect(await status(voided(id))).toBe(409);
  expect(await status(done(id))).toBe(200);
});
