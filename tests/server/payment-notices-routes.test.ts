/**
 * The member's side of ways to pay (docs/spec-payment-options.md §5): my-ways,
 * "I've Sent It", Undo, the desk's list and dismiss. A notice moves no money.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { boardTitleToActor } from "#core/shared/permissions";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: PERSONAS.owner, db: {} };
let fake: ReturnType<typeof stubGlobals>;
const routes: Record<string, (e: any) => Promise<any>> = {};
/** Who the session is: Ann unless a test says otherwise. */
let me = { userId: ID.userAnn, memberId: ID.memberAnn };

const db = (): Db => {
  const base = seed();
  Object.assign(base.hoa_organizations![0]!, {
    slug: "lenox",
    state: "FL",
    payment_setup: "hoa_connect",
    payment_options: { v: 1, methods: { zelle: true, check: false, bill_pay: false, online: false, quickbooks_link: false, external: false } },
  });
  return {
    ...base,
    pay_to_accounts: [{ id: "acct", organization: ORG, name: "Operating", is_default: true, status: "active", zelle_address: "dues@x.test", zelle_name: "Lenox" }],
    finance_funds: [{ id: "fund-op", organization: ORG, name: "Operating", kind: "operating", status: "active", pay_to: null }],
    payment_requests: [
      { id: "c1", organization: ORG, member: ID.memberAnn, status: "active", request_type: "dues", amount: "350.00", amount_paid: "0", due_date: "2020-01-01", fund: "fund-op", unit: null, title: "Dues" },
    ],
    payment_allocations: [],
    payment_transactions: [],
    payment_notices: [],
    hoa_member_units: [],
    external_ledger: [],
    quickbooks_links: [],
    bank_accounts: [],
  };
};

const today = () => new Date().toISOString().slice(0, 10);
const call = (name: string, body: Record<string, unknown> = {}, params?: Record<string, string>) =>
  routes[name]!(ev({ body: { orgId: ORG, ...body }, query: { orgId: ORG }, params }));
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read") && c.op !== "aggregate");
const key = "11111111-1111-4111-8111-111111111111";
const send = (over: Record<string, unknown> = {}) => call("post", { amount: 350, method: "zelle", sentOn: today(), payToId: "acct", clientKey: key, ...over });

beforeAll(async () => {
  process.env.PAYMENT_OPTIONS = "1";
  fake = stubGlobals(state);
  const batch = (await import("#core/server/utils/directus-graphql")).readItemsBatchRest;
  vi.stubGlobal("readItemsBatch", batch);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: me.userId }));
  vi.stubGlobal("requireMembership", async () => ({ memberId: me.memberId }));
  vi.stubGlobal("orgMembersSpec", () => ({ collection: "hoa_members", filter: {}, fields: ["id"], limit: -1 }));
  vi.stubGlobal("seatsOfMembers", () => []);
  vi.stubGlobal("orgHatsFrom", async () => ({
    userId: state.who.userId,
    isAdmin: !!state.who.admin,
    offices: state.who.office ? [boardTitleToActor(state.who.office)!] : [],
    managerGrants: state.who.grants ?? null,
  }));
  routes.ways = (await import("#core/server/api/org/money/my-ways.get")).default;
  routes.post = (await import("#core/server/api/org/money/notices/index.post")).default;
  routes.withdraw = (await import("#core/server/api/org/money/notices/[id]/withdraw.post")).default;
  routes.list = (await import("#core/server/api/org/money/notices/index.get")).default;
  routes.dismiss = (await import("#core/server/api/org/money/notices/[id]/dismiss.post")).default;
});
afterAll(() => void delete process.env.PAYMENT_OPTIONS);

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.owner;
  me = { userId: ID.userAnn, memberId: ID.memberAnn };
  fake.reset();
});

describe("my-ways", () => {
  it("shows what the household owes and where to send it", async () => {
    const res = await call("ways");
    expect(res.ways.groups[0]).toMatchObject({ payToId: "acct", cents: 35000 });
    expect(res.ways.groups[0].sends[0]).toMatchObject({ method: "zelle", address: "dues@x.test" });
    expect(res.ways.online).toBeNull();
    expect(res.notices).toEqual([]);
  });

  it("refuses an owner the caller does not pay for", async () => {
    routes.ways; // the representative path reads the caller's links first
    await expect(routes.ways!(ev({ query: { orgId: ORG, payer: ID.memberBob } }))).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("I've sent it", () => {
  it("records a notice and moves no money", async () => {
    const before = JSON.stringify([state.db.payment_requests, state.db.payment_transactions, state.db.payment_allocations]);
    const res = await send();
    expect(res.notice).toMatchObject({ amount: 350, method: "zelle", payToId: "acct" });
    expect(state.db.payment_notices![0]).toMatchObject({ member: ID.memberAnn, status: "open", created_by: ID.userAnn, client_key: `notice:${key}` });
    expect(writes()).toHaveLength(1);
    expect(JSON.stringify([state.db.payment_requests, state.db.payment_transactions, state.db.payment_allocations])).toBe(before);
    expect((await call("ways")).ways.groups[0].sentCents).toBe(35000);
  });

  it("answers the same key with the first notice", async () => {
    const first = await send();
    const again = await send({ amount: 999 });
    expect(again.notice.id).toBe(first.notice.id);
    expect(state.db.payment_notices).toHaveLength(1);
  });

  it("refuses a future day and another community's account", async () => {
    await expect(send({ sentOn: "2999-01-01" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(send({ payToId: "elsewhere" })).rejects.toMatchObject({ statusCode: 400 });
    expect(writes()).toHaveLength(0);
  });

  it("lets only its member take it back, once", async () => {
    const { notice } = await send();
    me = { userId: ID.userBob, memberId: ID.memberBob };
    await expect(call("withdraw", {}, { id: notice.id })).rejects.toMatchObject({ statusCode: 404 });
    me = { userId: ID.userAnn, memberId: ID.memberAnn };
    await call("withdraw", {}, { id: notice.id });
    expect(state.db.payment_notices![0]).toMatchObject({ status: "withdrawn", settled_by: ID.userAnn });
    await expect(call("withdraw", {}, { id: notice.id })).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("the desk", () => {
  it("lists stale notices first; an owner cannot read or dismiss", async () => {
    state.db.payment_notices = [
      { id: "new", organization: ORG, member: ID.memberAnn, method: "zelle", amount: "1.00", sent_on: today(), status: "open" },
      { id: "old", organization: ORG, member: ID.memberBob, method: "check", amount: "2.00", sent_on: "2020-01-01", status: "open" },
    ];
    await expect(call("list")).rejects.toMatchObject({ statusCode: 403 });
    await expect(call("dismiss", {}, { id: "old" })).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.admin;
    const res = await call("list");
    expect(res.notices.map((n: any) => [n.id, n.stale])).toEqual([["old", true], ["new", false]]);
    await call("dismiss", {}, { id: "old" });
    expect(state.db.payment_notices[1]).toMatchObject({ status: "dismissed" });
  });
});
