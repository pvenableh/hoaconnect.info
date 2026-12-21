/**
 * The payment-options routes (docs/spec-payment-options.md §4, §5): the flag,
 * who may do what, the default account, autopay, the ledger and the QR code.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { boardTitleToActor } from "#core/shared/permissions";
import { ORG, PERSONAS, ev, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
const routes: Record<string, (e: any) => Promise<any>> = {};
const audit: any[] = [];
const billingManager: Who = { ...PERSONAS.manager, grants: { billing: true } };

const db = (): Db => {
  const base = seed();
  Object.assign(base.hoa_organizations![0]!, { state: "FL", default_monthly_dues: "350.00" });
  return {
    ...base,
    pay_to_accounts: [],
    bank_accounts: [],
    payment_methods: [],
    finance_funds: [{ id: "fund-op", organization: ORG, name: "Operating", kind: "operating", status: "active", pay_to: null }],
  };
};
const org = () => state.db.hoa_organizations![0]!;
const call = (name: string, body: Record<string, unknown> = {}, params?: Record<string, string>) =>
  routes[name]!(ev({ body: { orgId: ORG, ...body }, query: { orgId: ORG }, params }));
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read") && c.op !== "aggregate");

beforeAll(async () => {
  process.env.PAYMENT_OPTIONS = "1";
  fake = stubGlobals(state);
  const batch = (await import("#core/server/utils/directus-graphql")).readItemsBatchRest;
  vi.stubGlobal("readItemsBatch", batch);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("orgMembersSpec", () => ({ collection: "hoa_members", filter: {}, fields: ["id"], limit: -1 }));
  vi.stubGlobal("seatsOfMembers", () => []);
  vi.stubGlobal("orgHatsFrom", async () => ({
    userId: state.who.userId,
    isAdmin: !!state.who.admin,
    offices: state.who.office ? [boardTitleToActor(state.who.office)!] : [],
    managerGrants: state.who.grants ?? null,
  }));
  vi.stubGlobal("writeAuditEntry", async (entry: any) => void audit.push(entry));
  vi.stubGlobal("ledgerActorFor", async () => ({ userId: state.who.userId, name: "Ada Min", email: "ada@example.test" }));
  routes.get = (await import("#core/server/api/org/money/ways-to-pay.get")).default;
  routes.patch = (await import("#core/server/api/org/money/ways-to-pay.patch")).default;
  routes.create = (await import("#core/server/api/org/money/pay-to/index.post")).default;
  routes.update = (await import("#core/server/api/org/money/pay-to/[id].patch")).default;
  routes.setup = (await import("#core/server/api/org/money/setup.post")).default;
});
afterAll(() => void delete process.env.PAYMENT_OPTIONS);

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  audit.length = 0;
  fake.reset();
});

describe("the flag", () => {
  it("off answers 503 and reads nothing", async () => {
    delete process.env.PAYMENT_OPTIONS;
    try {
      await expect(call("get")).rejects.toMatchObject({ statusCode: 503, data: { reason: "payment_options_not_ready" } });
      expect(fake.calls).toHaveLength(0);
    } finally {
      process.env.PAYMENT_OPTIONS = "1";
    }
  });
});

describe("who may do what", () => {
  it("owners read nothing; board seats read but switch nothing", async () => {
    state.who = PERSONAS.owner;
    await expect(call("get")).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.board;
    await expect(call("get")).resolves.toMatchObject({ setup: "hoa_connect", chosen: false });
    await expect(call("patch", { methods: { zelle: true } })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toHaveLength(0);
  });

  it("a billing manager switches methods but cannot change where money goes or the setup", async () => {
    state.who = billingManager;
    await call("patch", { methods: { zelle: true } });
    await expect(call("create", { name: "Operating", zelleAddress: "a@x.test" })).rejects.toMatchObject({ statusCode: 403 });
    await expect(call("setup", { answers: { books: "hoa_connect", bills: "hoa_connect", paysToday: [] } })).rejects.toMatchObject({ statusCode: 403 });
    expect(audit.map((a) => a.summary)).toEqual(["Ways to pay changed by Ada Min: Zelle on."]);
  });

  it("the demo is read only", async () => {
    org().is_demo = true;
    await expect(call("patch", { methods: { zelle: true } })).rejects.toMatchObject({ statusCode: 403, data: { reason: "demo" } });
  });
});

describe("pay-to accounts", () => {
  it("the first is the default, which cannot be archived; the ledger names fields, never values", async () => {
    const first = await call("create", { name: "Operating", zelleAddress: "dues@x.test", checkPayee: "Lenox" });
    expect(first.isDefault).toBe(true);
    expect(audit[0].summary).toBe("Where members send money changed by Ada Min: Operating, Zelle address and check payee.");
    expect(JSON.stringify(audit)).not.toContain("dues@x.test");
    await expect(call("update", { status: "archived" }, { id: first.id })).rejects.toMatchObject({ statusCode: 409, data: { reason: "default_account" } });

    const second = await call("create", { name: "Roof", zelleAddress: "roof@x.test", fundIds: ["fund-op"] });
    expect(second.isDefault).toBe(false);
    expect(state.db.finance_funds![0]!.pay_to).toBe(second.id);
    await call("update", { isDefault: true }, { id: second.id });
    expect(state.db.pay_to_accounts!.filter((a) => a.is_default).map((a) => a.id)).toEqual([second.id]);
    await call("update", { status: "archived" }, { id: first.id });
    expect(state.db.pay_to_accounts![0]!.status).toBe("archived");
  });

  it("a fund left off a change goes back to the default account", async () => {
    state.db.finance_funds!.push({ id: "fund-roof", organization: ORG, name: "Roof", kind: "special", status: "active", pay_to: null });
    await call("create", { name: "Operating", zelleAddress: "dues@x.test" });
    const roof = await call("create", { name: "Roof", zelleAddress: "roof@x.test", fundIds: ["fund-op", "fund-roof"] });
    expect(state.db.finance_funds!.map((f) => f.pay_to)).toEqual([roof.id, roof.id]);
    await call("update", { fundIds: ["fund-roof"] }, { id: roof.id });
    expect(state.db.finance_funds!.map((f) => f.pay_to)).toEqual([null, roof.id]);
    await call("update", { fundIds: [] }, { id: roof.id });
    expect(state.db.finance_funds!.map((f) => f.pay_to)).toEqual([null, null]);
  });

  it("refuses a bad Zelle address and another community's fund", async () => {
    await expect(call("create", { name: "A", zelleAddress: "not one" })).rejects.toMatchObject({ statusCode: 422 });
    await expect(call("create", { name: "A", fundIds: ["elsewhere"] })).rejects.toMatchObject({ statusCode: 400 });
    expect(writes()).toHaveLength(0);
  });
});

describe("PATCH ways-to-pay", () => {
  it("will not turn online off while households have autopay", async () => {
    state.db.payment_methods = [{ id: "p1", organization: ORG, member: "m1", is_autopay: true, status: "active" }];
    await expect(call("patch", { methods: { online: false } })).rejects.toMatchObject({ statusCode: 409, data: { reason: "autopay_active", count: 1 } });
    expect(writes()).toHaveLength(0);
  });

  it("offers no card-only fee under Florida law", async () => {
    org().governing_law = "fl_718";
    await expect(call("patch", { feePayer: "owner_card" })).rejects.toMatchObject({ statusCode: 422, data: { reason: "fee_not_offered" } });
    org().governing_law = null;
    await call("patch", { feePayer: "owner_card" });
    expect(org().convenience_fee_payer).toBe("owner_card");
    expect(audit).toHaveLength(0);
  });
});

describe("POST setup", () => {
  it("writes the setup and preset once", async () => {
    const answers = { books: "quickbooks", bills: "bookkeeper", paysToday: ["bill_pay"] };
    await expect(call("setup", { answers })).resolves.toMatchObject({ setup: "quickbooks_bookkeeper_bills" });
    expect(org().payment_options.methods).toMatchObject({ bill_pay: true, quickbooks_link: true, online: false });
    expect(audit[0].summary).toBe("Payment setup set to QuickBooks with bookkeeper billing by Ada Min.");
    await expect(call("setup", { answers })).rejects.toMatchObject({ statusCode: 409, data: { reason: "setup_chosen" } });
  });

  it("will not turn online off while households have autopay", async () => {
    state.db.payment_methods = [{ id: "p1", organization: ORG, member: "m1", is_autopay: true, status: "active" }];
    await expect(call("setup", { answers: { books: "other", bills: "other", paysToday: [] } })).rejects.toMatchObject({ statusCode: 409, data: { reason: "autopay_active", count: 1 } });
    expect(writes()).toHaveLength(0);
    await expect(call("setup", { answers: { books: "hoa_connect", bills: "hoa_connect", paysToday: [] } })).resolves.toMatchObject({ setup: "hoa_connect" });
  });
});
