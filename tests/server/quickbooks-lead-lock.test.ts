/**
 * The lead lock (docs/spec-quickbooks.md §4, Decided Q3 and Q6): while a
 * community's QuickBooks link is not frozen and its mode is `quickbooks_leads`,
 * every app money write refuses with 409 `quickbooks_leads` and writes nothing.
 * Before the schema (Directus answers 403 for the unknown collection) the lock
 * is off and no money write fails for it.
 *
 * ORG: Ada is its admin. OTHER has a link of its own, which never reaches ORG.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let baseDirectus: () => any;
let lock: typeof import("#core/server/utils/quickbooks");
const handlers: Record<string, (e: any) => Promise<any>> = {};

const link = (over: Record<string, unknown> = {}) => ({ id: uuid(700), organization: ORG, mode: "quickbooks_leads", status: "live", ...over });
const F_OP = uuid(901);

function db(links: Array<Record<string, unknown>> = []): Db {
  const base = seed();
  return {
    ...base,
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    finance_funds: [{ id: F_OP, organization: ORG, name: "Operating", kind: "operating", status: "active" }],
    payment_requests: [],
    payment_transactions: [],
    payment_allocations: [],
    money_approvals: [],
    quickbooks_links: links,
  };
}
const writes = () => fake.calls.filter((c) => !String(c.op).startsWith("read"));
const reads = (collection: string) => fake.calls.filter((c) => String(c.op).startsWith("read") && c.collection === collection);

/** A Directus that answers 403 for the QuickBooks collections, as it does before the schema. */
function schemaMissing() {
  const inner = fake;
  const base = baseDirectus;
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.collection === "quickbooks_links") {
        inner.calls.push(op);
        throw Object.assign(new Error("Forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });
      }
      return base().request(op);
    },
  }));
}

beforeAll(async () => {
  fake = stubGlobals(state);
  baseDirectus = (globalThis as any).getTypedDirectus;
  await stubMoney(state);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("fundsOnFor", async () => true);
  vi.stubGlobal("requireAdminAccess", async (_e: unknown, org: string) => {
    if (!state.who.admin || org !== ORG) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: state.who.userId };
  });
  vi.stubGlobal("requireMoneyEnter", async () => ({ userId: state.who.userId }));
  vi.stubGlobal("resolveFund", (await import("#core/server/utils/funds")).resolveFund);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  vi.stubGlobal("numericMoney", (await import("#core/server/utils/money-access")).numericMoney);
  for (const mod of ["fund-assessments", "funds"]) for (const [k, v] of Object.entries(await import(/* @vite-ignore */ `#core/server/utils/${mod}`))) vi.stubGlobal(k, v);
  vi.stubGlobal("notifyPaymentReceived", async () => true);
  lock = await import("#core/server/utils/quickbooks");
  const route = async (name: string, path: string) => (handlers[name] = (await import(/* @vite-ignore */ path)).default);
  await route("charge", "#core/server/api/org/money/charges/index.post");
  await route("correct", "#core/server/api/org/money/charges/[id].patch");
  await route("waive", "#core/server/api/org/money/charges/[id]/waive.post");
  await route("move", "#core/server/api/org/money/charges/[id]/move.post");
  await route("withdraw", "#core/server/api/org/money/charges/[id]/withdraw.post");
  await route("record", "#core/server/api/org/payments/record.post");
  await route("reverse", "#core/server/api/org/payments/[id]/reverse.post");
  await route("edit", "#core/server/api/org/payments/[id].patch");
  await route("publish", "#core/server/api/org/funds/assessments/index.post");
  await route("decide", "#core/server/api/org/money/approvals/[id]/decide.post");
});

beforeEach(() => {
  state.db = db([link()]);
  state.who = PERSONAS.admin;
  fake.reset();
  vi.stubGlobal("getTypedDirectus", baseDirectus);
  lock.resetAccountingLeadCache();
});

const CHARGE = { member: ID.memberBob, request_type: "assessment", title: "Roof", amount: 120, due_date: "2026-12-31" };
const T = uuid(950);
const calls: Record<string, () => Promise<any>> = {
  "POST money/charges": () => handlers.charge!(ev({ body: { orgId: ORG, charge: CHARGE } })),
  "charge correction (PATCH)": () => handlers.correct!(ev({ params: { id: uuid(951) }, body: { orgId: ORG, title: "New" } })),
  "charge waive": () => handlers.waive!(ev({ params: { id: uuid(951) }, body: { orgId: ORG, reason: "Hardship" } })),
  "charge move": () => handlers.move!(ev({ params: { id: uuid(951) }, body: { orgId: ORG, member: ID.memberAnn, reason: "Wrong unit" } })),
  "charge withdraw": () => handlers.withdraw!(ev({ params: { id: uuid(951) }, body: { orgId: ORG, reason: "Entered twice" } })),
  "POST payments/record": () =>
    handlers.record!(ev({ body: { orgId: ORG, memberId: ID.memberBob, amount: 100, method: "check", receivedOn: "2026-11-14", clientKey: crypto.randomUUID() } })),
  "payments/[id]/reverse": () => handlers.reverse!(ev({ params: { id: T }, body: { orgId: ORG, amount: 10, reason: "returned", clientKey: crypto.randomUUID() } })),
  "payments/[id] edit": () => handlers.edit!(ev({ params: { id: T }, body: { orgId: ORG, notes: "x" } })),
  "assessment publish": () =>
    handlers.publish!(
      ev({ body: { orgId: ORG, key: uuid(960), purpose: "Roof", totalAmount: 1000, split_method: "equal", co_owner_split: "primary", installments: [{ dueDate: "2027-01-01", share: 1 }], fund: { name: "Roof fund" } } })
    ),
};
const refused = { statusCode: 409, data: { reason: "quickbooks_leads" } };

describe("accountingLead", () => {
  it("is true for a live link in quickbooks_leads mode, in any non-frozen status", async () => {
    for (const status of ["backfilling", "live", "failing"]) {
      state.db.quickbooks_links = [link({ status })];
      expect(await lock.accountingLead(ORG)).toBe(true);
    }
  });

  it("is false for no link, a frozen link, app_leads mode, and another community's link", async () => {
    for (const rows of [[], [link({ status: "frozen" })], [link({ mode: "app_leads" })], [link({ organization: OTHER })]]) {
      state.db.quickbooks_links = rows;
      expect(await lock.accountingLead(ORG)).toBe(false);
    }
  });

  it("answers false before the schema, and remembers it: the second ask reads nothing", async () => {
    schemaMissing();
    expect(await lock.accountingLead(ORG)).toBe(false);
    expect(await lock.accountingLead(ORG)).toBe(false);
    expect(reads("quickbooks_links")).toHaveLength(1);
  });

  it("still throws for a failure that is not the missing schema", async () => {
    vi.stubGlobal("getTypedDirectus", () => ({ request: async () => Promise.reject(Object.assign(new Error("down"), { response: { status: 500 } })) }));
    await expect(lock.accountingLead(ORG)).rejects.toThrow("down");
  });

  it("readBatchWithLead reads the link inside the route's batch, or runs it again without the link", async () => {
    const batch = vi.fn(async (specs: Record<string, any>) => Object.fromEntries(Object.keys(specs).map((k) => [k, k === "__quickbooks_lead" ? [{ id: "x" }] : [k]])));
    expect(await lock.readBatchWithLead(batch, { a: { collection: "a" } }, ORG)).toEqual({ read: { a: ["a"] }, lead: true });
    expect(batch).toHaveBeenCalledTimes(1);

    const missing = vi.fn(async (specs: Record<string, any>) => {
      if ("__quickbooks_lead" in specs) throw Object.assign(new Error("Forbidden"), { response: { status: 403 } });
      return { a: ["a"] };
    });
    expect(await lock.readBatchWithLead(missing, { a: { collection: "a" } }, ORG)).toEqual({ read: { a: ["a"] }, lead: false });
    expect(missing).toHaveBeenCalledTimes(2);
    // Remembered: the next batch carries no link spec at all.
    await lock.readBatchWithLead(missing, { a: { collection: "a" } }, ORG);
    expect(missing).toHaveBeenCalledTimes(3);
  });
});

describe("while QuickBooks leads, every app money write refuses 409 quickbooks_leads", () => {
  for (const [name, call] of Object.entries(calls)) {
    it(`${name}: refused, nothing written`, async () => {
      await expect(call()).rejects.toMatchObject(refused);
      expect(writes()).toHaveLength(0);
    });
  }

  it("refuses only after the gate: a resident learns nothing from asking", async () => {
    state.who = PERSONAS.owner;
    await expect(calls["POST money/charges"]!()).rejects.toMatchObject({ statusCode: 403 });
    await expect(calls["POST payments/record"]!()).rejects.not.toMatchObject(refused);
  });

  it("does not refuse another community's admin for ORG's link", async () => {
    state.db.quickbooks_links = [link({ organization: OTHER })];
    expect(await calls["POST money/charges"]!()).toMatchObject({ amount: 120 });
  });
});

describe("when QuickBooks does not lead, or the schema is not there", () => {
  it("a frozen link lets the money write through", async () => {
    state.db.quickbooks_links = [link({ status: "frozen" })];
    expect(await calls["POST money/charges"]!()).toMatchObject({ amount: 120 });
    expect(await calls["POST payments/record"]!()).toMatchObject({ recordedPayment: true, replayed: false });
  });

  it("with no quickbooks_links collection, charges and payments are written as before", async () => {
    schemaMissing();
    expect(await calls["POST money/charges"]!()).toMatchObject({ amount: 120 });
    expect(await calls["POST payments/record"]!()).toMatchObject({ recordedPayment: true, replayed: false });
    expect(state.db.payment_transactions).toHaveLength(1);
  });
});

describe("a waiver or move approval is not settled while QuickBooks leads", () => {
  it("decide refuses 409 quickbooks_leads before anything is read or written about the charge", async () => {
    vi.stubGlobal("requireMoneyRead", async () => ({ userId: state.who.userId }));
    state.db.money_approvals = [{ id: uuid(970), organization: ORG, kind: "waive", charge: uuid(951), state: "pending", round: 1, excluded: [], needed: 1 }];
    await expect(handlers.decide!(ev({ params: { id: uuid(970) }, body: { orgId: ORG, decision: "approve" } }))).rejects.toMatchObject(refused);
    expect(writes()).toHaveLength(0);
  });
});

describe("a QuickBooks copy stays read-only once the link is frozen (Decided 10)", () => {
  const mirrored = { id: uuid(951), organization: ORG, member: ID.memberBob, source: "quickbooks", status: "active", title: "Invoice 1001", amount: 120, amount_paid: 0, amount_remaining: 120, due_date: "2026-12-31" };
  const calls2: Record<string, () => Promise<any>> = {
    "charge correction (PATCH)": calls["charge correction (PATCH)"]!,
    "charge waive": calls["charge waive"]!,
    "charge move": calls["charge move"]!,
    "charge withdraw": calls["charge withdraw"]!,
  };
  for (const [name, call] of Object.entries(calls2)) {
    it(`${name}: 409 quickbooks_mirrored, nothing written`, async () => {
      state.db.quickbooks_links = [link({ status: "frozen" })];
      state.db.payment_requests = [{ ...mirrored }];
      await expect(call()).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_mirrored" } });
      expect(writes()).toHaveLength(0);
    });
  }
});
