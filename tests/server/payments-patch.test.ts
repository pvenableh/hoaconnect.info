/**
 * PATCH /api/org/payments/[id] (docs/spec-receivables.md §4, Decided 10): a
 * recorded offline payment's reference, notes and deposit can change; amount,
 * method, date and lines never do (reverse and record again). Payments move
 * only between open deposits. Stripe payments are never touched.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const U = { max: uuid(304), bill: uuid(305) };
const M = { max: uuid(314), bill: uuid(315) };
const WHO = {
  admin: PERSONAS.admin,
  ann: PERSONAS.board,
  max: { userId: U.max, memberId: M.max } as Who,
  bill: { userId: U.bill, memberId: M.bill } as Who,
  bob: PERSONAS.owner,
};
const T = { check: uuid(901), legacy: uuid(902), stripe: uuid(903), closedIn: uuid(904) };
const DEP = { open: uuid(851), open2: uuid(852), closed: uuid(853), theirs: uuid(854) };

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.max, organization: ORG, user: U.max, first_name: "Max", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: { projects: true } },
      { id: M.bill, organization: ORG, user: U.bill, first_name: "Bill", last_name: "Ing", status: "active", role: ROLE.pm, manager_permissions: { billing: true } },
    ],
    payment_deposits: [
      { id: DEP.open, organization: ORG, status: "open" },
      { id: DEP.open2, organization: ORG, status: "open" },
      { id: DEP.closed, organization: ORG, status: "closed" },
      { id: DEP.theirs, organization: OTHER, status: "open" },
    ],
    payment_transactions: [
      { id: T.check, organization: ORG, member: ID.memberBob, amount: 300, status: "succeeded", stripe_payment_intent_id: `offline_${uuid(1)}`, method: "check", reference: "1042", notes: "Drop box", deposit: DEP.open },
      { id: T.legacy, organization: ORG, member: ID.memberBob, amount: 300, status: "succeeded", stripe_payment_intent_id: `offline_${uuid(2)}`, notes: "Check 1042, received 2026-11-14. Recorded by Ada Min.\nDrop box" },
      { id: T.stripe, organization: ORG, member: ID.memberBob, amount: 50, status: "succeeded", stripe_payment_intent_id: "pi_1", stripe_charge_id: "ch_1", stripe_payment_method: "card" },
      { id: T.closedIn, organization: ORG, member: ID.memberBob, amount: 75, status: "succeeded", stripe_payment_intent_id: `offline_${uuid(3)}`, method: "cash", deposit: DEP.closed },
    ],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let handler: (e: any) => Promise<any>;
const as = (who: Who) => (state.who = who);
const tx = (id: string) => state.db.payment_transactions!.find((t) => t.id === id)!;
const patch = (id: string, body: Record<string, unknown>) => handler(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const fail = async (id: string, body: Record<string, unknown>) => (await patch(id, body).catch((e: unknown) => e)) as any;

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, key: string) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && featureOn(org.modules, key)) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  handler = (await import("#core/server/api/org/payments/[id].patch")).default;
});

beforeEach(() => {
  state.db = db();
  as(WHO.admin);
  fake.reset();
  vi.stubEnv("RECEIVABLES_FIELDS", "1");
});
afterEach(() => vi.unstubAllEnvs());

describe("what can change", () => {
  it("reference, notes, and the deposit between open ones", async () => {
    expect(await patch(T.check, { reference: " 1043 ", notes: "Second try", depositId: DEP.open2 })).toMatchObject({ updated: true, reference: "1043", notes: "Second try", deposit: DEP.open2 });
    expect(tx(T.check)).toMatchObject({ reference: "1043", notes: "Second try", deposit: DEP.open2, amount: 300, method: "check" });
    await patch(T.check, { depositId: null });
    expect(tx(T.check).deposit).toBeNull();
  });

  it("amount, method, date, lines or household: 400, nothing written", async () => {
    for (const over of [{ amount: 1 }, { method: "cash" }, { receivedOn: "2026-11-01" }, { lines: [] }, { memberId: ID.memberAnn }]) {
      expect((await fail(T.check, { reference: "9", ...over }))?.statusCode, JSON.stringify(over)).toBe(400);
    }
    expect((await fail(T.check, {}))?.statusCode).toBe(400);
    expect(tx(T.check)).toMatchObject({ reference: "1042", amount: 300 });
  });

  it("never out of a closed deposit, never into a closed or another community's one", async () => {
    expect((await fail(T.closedIn, { depositId: DEP.open }))?.statusCode).toBe(409);
    expect((await fail(T.check, { depositId: DEP.closed }))?.statusCode).toBe(409);
    expect((await fail(T.check, { depositId: DEP.theirs }))?.statusCode).toBe(409);
    expect(tx(T.check).deposit).toBe(DEP.open);
    expect(tx(T.closedIn).deposit).toBe(DEP.closed);
  });

  it("a Stripe payment: 409; another community's: 404", async () => {
    expect((await fail(T.stripe, { notes: "x" }))?.statusCode).toBe(409);
    expect(tx(T.stripe).notes).toBeUndefined();
    expect((await fail(uuid(999), { notes: "x" }))?.statusCode).toBe(404);
  });
});

describe("before the schema (RECEIVABLES_FIELDS unset)", () => {
  beforeEach(() => vi.stubEnv("RECEIVABLES_FIELDS", "0"));

  it("notes change and keep the recorded line; reference and deposit are refused", async () => {
    await patch(T.legacy, { notes: "Signed by both owners" });
    expect(tx(T.legacy).notes).toBe("Check 1042, received 2026-11-14. Recorded by Ada Min.\nSigned by both owners");
    expect((await fail(T.legacy, { reference: "9" }))?.statusCode).toBe(409);
    expect((await fail(T.legacy, { depositId: DEP.open }))?.statusCode).toBe(409);
    expect(fake.calls.some((c: any) => c.collection === "payment_deposits")).toBe(false);
  });
});

describe("who edits", () => {
  it("an admin, a board seat and a manager with billing; an owner and a manager without billing 403", async () => {
    for (const who of [WHO.admin, WHO.ann, WHO.bill]) {
      as(who);
      expect(await patch(T.check, { notes: String(who.userId) }), String(who.userId)).toMatchObject({ updated: true });
    }
    for (const who of [WHO.bob, WHO.max]) {
      as(who);
      expect((await fail(T.check, { notes: "x" }))?.statusCode, String(who.userId)).toBe(403);
    }
  });
});
