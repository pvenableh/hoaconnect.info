/**
 * The bank queue's payee groups (docs/spec-bank-learner.md §7, plan 4.1): the
 * feed list says each waiting row's group; one confirm records the group's
 * money-out rows through record-expense's writer. Names are made up.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const tx = (id: string, extra: Record<string, unknown> = {}) => ({
  id, organization: ORG, account: "chk", date: "2027-02-03", amount: "-300.00", name: "MADE UP LAWN CO", merchant: null, pending: false, removed_at: null,
  match_kind: "none", deposit: null, payout: null, expense: null, vendor: null, source: "plaid", payee_key: null, learned: null, ...extra,
});
const KEY = "made up lawn";
const CALL_CAP = 20; // 36 before the batch writer

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, books_start_date: "2027-01-01", modules: { board: true, finance_level: "track" } } : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating" }],
    bank_accounts: [{ id: "chk", organization: ORG, name: "Operating checking", mask: "1234", status: "active", fund: null }],
    bank_transactions: [
      tx("r1", { date: "2027-02-03", amount: "-310.00" }),
      tx("r2", { date: "2027-03-03", amount: "-320.00" }),
      tx("r3", { date: "2027-04-03", amount: "-330.00" }),
      tx("done", { date: "2027-02-20", amount: "-340.00", match_kind: "ignored" }),
      tx("dep", { amount: "400.00", date: "2027-02-04" }),
      tx("zelle", { name: "ZELLE PAYMENT TO MADE UP PERSON", date: "2027-02-05", amount: "-90.00" }),
    ],
    payment_expenses: [],
    payee_memory: [{
      id: "m1", organization: ORG, key: `${ORG}:out:${KEY}`, payee_key: KEY, direction: "out", label: "Made Up Lawn", total: 3,
      answers: [{ kind: "expense", category: "landscaping", vendor: null, fund: null, count: 3, first_at: "2027-01-01T00:00:00Z", last_at: "2027-01-20T00:00:00Z" }],
      last_tagged_at: "2027-01-20T00:00:00Z", last_corrected_at: null, assistant: null,
    }],
    money_approvals: [],
  };
}

const state: { who: Who; db: Db; fail?: any } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let feed: (e: any) => Promise<any>;
let confirm: (e: any) => Promise<any>;
let single: (e: any) => Promise<any>;

const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;
const mine = () => state.db.payment_expenses!.filter((x) => x.paid_at_bank);
const go = (over: Record<string, unknown> = {}) => confirm(ev({ body: { orgId: ORG, key: KEY, rowIds: ["r1", "r2", "r3"], category: "landscaping", ...over } }));
const code = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, key: string) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && (key === "expenses" || featureOn(org.modules, key))) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  feed = (await import("#core/server/api/org/bank/transactions/index.get")).default;
  confirm = (await import("#core/server/api/org/bank/transactions/confirm-group.post")).default;
  single = (await import("#core/server/api/org/bank/transactions/[id]/record-expense.post")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
  cap.ledger.length = 0;
});

describe("the feed's groups", () => {
  it("rows with one key and one suggestion form a group; money in, a person rail and handled rows do not", async () => {
    const r = await feed(ev({ query: { orgId: ORG } }));
    expect(r.groups).toEqual([expect.objectContaining({ key: KEY, category: "landscaping", strength: "strong", count: 3, rowIds: expect.arrayContaining(["r1", "r2", "r3"]) })]);
    expect(r.groups[0].reason).toBeTruthy();
    const by = new Map<string, any>(r.transactions.map((t: any) => [t.id, t]));
    for (const id of ["r1", "r2", "r3"]) expect(by.get(id)).toMatchObject({ payeeKey: KEY, groupKey: KEY, suggestion: { category: "landscaping" } });
    for (const id of ["dep", "zelle", "done"]) expect(by.get(id).groupKey).toBeUndefined();
  });
});

describe("POST bank/transactions/confirm-group", () => {
  it("records one expense per row, links each, teaches the payee once", async () => {
    const res = await go();
    expect(res).toMatchObject({ recorded: 3, handled: 0, notGroupable: 0, held: [] });
    expect(mine().map((e) => e.amount).sort()).toEqual([310, 320, 330]);
    for (const id of ["r1", "r2", "r3"]) expect(row(id)).toMatchObject({ match_kind: "expense", matched_by: PERSONAS.admin.userId });
    expect(cap.ledger.map((l) => l.event_type)).toEqual(["expense_recorded", "expense_recorded", "expense_recorded"]);
    expect(state.db.payee_memory).toHaveLength(1);
    expect(state.db.payee_memory![0]!.total).toBe(6);
  });

  it("a six-row confirm makes few requests", async () => {
    state.db.bank_transactions!.push(...["r4", "r5", "r6"].map((id, i) => tx(id, { date: `2027-0${5 + i}-03`, amount: `-${340 + i * 10}.00` })));
    fake.reset();
    const res = await go({ rowIds: ["r1", "r2", "r3", "r4", "r5", "r6"] });
    expect(res.recorded).toBe(6);
    const n = fake.calls.length;
    console.log("CONFIRM6 requests:", n);
    expect(n).toBeLessThanOrEqual(CALL_CAP);
  });

  it("a repeat confirm writes nothing", async () => {
    await go();
    const before = JSON.stringify([state.db.payment_expenses, state.db.bank_transactions]);
    const res = await go();
    expect(res).toMatchObject({ recorded: 0, handled: 3 });
    expect(JSON.stringify([state.db.payment_expenses, state.db.bank_transactions])).toBe(before);
    expect(cap.ledger).toHaveLength(3);
  });

  it("refuses a deposit, a person rail, and a row someone handled or of another key: none is recorded", async () => {
    const res = await go({ rowIds: ["r1", "dep", "zelle", "done"] });
    expect(res).toMatchObject({ recorded: 1, notGroupable: 2, handled: 1 });
    expect(row("dep").match_kind).toBe("none");
    expect(row("zelle").match_kind).toBe("none");
    expect(mine()).toHaveLength(1);
    expect((await go({ key: "another payee", rowIds: ["r2"] })).recorded).toBe(0);
    expect(row("r2").match_kind).toBe("none");
  });

  it("holds out a row with a possible matching expense and names it", async () => {
    state.db.payment_expenses!.push({ id: "11111111-1111-5111-a111-111111111111", organization: ORG, title: "Lawn", vendor: "X", amount: 320, status: "paid", paid_date: "2027-03-02", expense_date: "2027-03-02" });
    const res = await go();
    expect(res.recorded).toBe(2);
    expect(res.held).toEqual([expect.objectContaining({ id: "r2", expenses: [expect.objectContaining({ amount: 320 })] })]);
    expect(row("r2").match_kind).toBe("none");
  });

  it("matches what record-expense writes for one row", async () => {
    await single(ev({ params: { id: "r1" }, body: { orgId: ORG, category: "landscaping" } }));
    const one = mine()[0]!;
    await go({ rowIds: ["r2"] });
    const [, two] = mine();
    expect({ ...two, id: 0, amount: 0, paid_date: 0, expense_date: 0, paid_reference: 0 }).toEqual({ ...one, id: 0, amount: 0, paid_date: 0, expense_date: 0, paid_reference: 0 });
  });

  it("the learner failing never fails the save", async () => {
    state.db.payee_memory = undefined as any;
    state.fail = { failCreate: "payee_memory" };
    expect((await go()).recorded).toBe(3);
  });

  it("gates: no session 401, an owner 403, the bank feed off 404, a bad body 400", async () => {
    state.who = PERSONAS.nobody;
    expect(await code(go())).toBe(401);
    state.who = PERSONAS.owner;
    expect(await code(go())).toBe(403);
    state.who = PERSONAS.admin;
    state.db.hoa_organizations = state.db.hoa_organizations!.map((o) => ({ ...o, modules: { board: true, finance_level: "off" } }));
    expect(await code(go())).toBe(404);
    state.db = db();
    expect(await code(go({ category: "nope" }))).toBe(400);
    expect(await code(go({ rowIds: [] }))).toBe(400);
    expect(mine()).toHaveLength(0);
  });
});
