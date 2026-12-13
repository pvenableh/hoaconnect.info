/**
 * POST /api/org/bank/transactions/:id/record-unidentified
 * (docs/spec-payments-desk.md §18.1, D-39; package 4.8): the money is in the
 * bank and nobody can say whose it is.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const U = { max: uuid(304) };
const M = { max: uuid(314) };
const WHO = { admin: PERSONAS.admin, max: { userId: U.max, memberId: M.max } as Who, bob: PERSONAS.owner };

function db(): Db {
  const base = seed();
  const tx = (id: string, extra: Record<string, unknown> = {}) => ({
    id, organization: ORG, account: "chk", date: "2026-12-01", amount: "300.00", name: "DEPOSIT", merchant: null, pending: false, removed_at: null,
    match_kind: "none", deposit: null, payout: null, unit: null, vendor: null, ...extra,
  });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" } } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.max, organization: ORG, user: U.max, first_name: "Max", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: { projects: true } },
    ],
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating" }],
    bank_accounts: [{ id: "chk", organization: ORG, name: "Operating checking", mask: "1234", status: "active", receives_payments: true }],
    bank_transactions: [tx("dep"), tx("named", { unit: uuid(901) }), tx("out", { amount: "-300.00" })],
    payment_requests: [],
    payment_deposits: [],
    payment_transactions: [],
    payment_allocations: [],
    money_approvals: [],
    quickbooks_links: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let handler: (e: any) => Promise<any>;

const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;
const call = (id: string, over: Record<string, unknown> = {}) =>
  handler(ev({ params: { id }, body: { orgId: ORG, clientKey: crypto.randomUUID(), method: "check", ...over } }));
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const reason = (p: Promise<any>) => p.then(() => null, (e) => e.data?.reason ?? null);

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, key: string) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && featureOn(org.modules, key)) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  handler = (await import("#core/server/api/org/bank/transactions/[id]/record-unidentified.post")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  fake.reset();
  cap.ledger.length = 0;
  vi.stubEnv("RECEIVABLES_FIELDS", "1");
});
afterEach(() => vi.unstubAllEnvs());

describe("record a bank row as Unidentified", () => {
  it("makes a closed one-payment deposit, matches the row and books no allocations", async () => {
    const res = await call("dep");
    expect(state.db.payment_transactions).toEqual([
      expect.objectContaining({ member: null, unidentified: true, amount: 300, received_on: "2026-12-01", deposit: res.depositId }),
    ]);
    expect(state.db.payment_allocations).toHaveLength(0);
    expect(state.db.payment_deposits).toEqual([expect.objectContaining({ id: res.depositId, status: "closed", bank_total: 300 })]);
    expect(row("dep")).toMatchObject({ match_kind: "deposit", deposit: res.depositId });
    expect(cap.ledger.map((e) => e.event_type)).toEqual(["payment_recorded", "deposit_matched"]);
  });

  it("two people recording the row at once make one payment (4.12)", async () => {
    const results = await Promise.allSettled([call("dep"), call("dep")]);
    expect(state.db.payment_transactions).toHaveLength(1);
    expect(state.db.payment_transactions![0]!.dedupe_key).toBe("bank_row:dep:1");
    expect(state.db.payment_deposits).toHaveLength(1);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason.data?.reason).toBe("already_recorded");
  });

  it("answers a replay of the key, booking nothing more", async () => {
    const clientKey = crypto.randomUUID();
    const first = await call("dep", { clientKey });
    expect(await call("dep", { clientKey })).toMatchObject({ replayed: true, transactionId: first.transactionId, matched: false });
    expect(state.db.payment_transactions).toHaveLength(1);
    expect(state.db.payment_deposits).toHaveLength(1);
  });

  it("refuses a row somebody confirmed a unit on, and money going out", async () => {
    expect(await reason(call("named"))).toBe("name_confirmed");
    expect(await reason(call("out"))).toBe("not_an_inflow");
    expect(state.db.payment_transactions).toHaveLength(0);
    expect(state.db.payment_deposits).toHaveLength(0);
  });

  it("is not for a manager without billing or an owner", async () => {
    for (const who of [WHO.max, WHO.bob]) {
      state.who = who;
      expect(await status(call("dep"))).toBe(403);
    }
    expect(state.db.payment_transactions).toHaveLength(0);
  });
});
