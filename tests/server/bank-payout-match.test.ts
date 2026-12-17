/**
 * Payouts matched to bank rows (docs/spec-payments-desk.md §7.3): the list's
 * candidates, confirm, the same again, taken, not a candidate, undo, and who.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const BILL = { userId: uuid(305), memberId: uuid(315), grants: { billing: true } } as Who;

function db(): Db {
  const base = seed();
  const tx = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, account: "chk", date: "2026-12-04", amount: "1284.50", name: "STRIPE TRANSFER", pending: false, removed_at: null, match_kind: "none", payout: null, ...extra,
  });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" } } : o)),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: BILL.memberId, organization: ORG, user: BILL.userId, first_name: "Bill", last_name: "Ing", status: "active", role: ROLE.pm, manager_permissions: { billing: true } },
    ],
    bank_accounts: [
      { id: "chk", organization: ORG, name: "Operating checking", mask: "1234", status: "active", receives_payments: true },
      { id: "sav", organization: ORG, name: "Savings", mask: "5678", status: "active", receives_payments: false },
    ],
    bank_transactions: [tx("r1", {}), tx("r2", { date: "2026-12-07" }), tx("other", { amount: "20.00" }), tx("sav", { account: "sav" })],
    stripe_payouts: [
      { id: "po", organization: ORG, stripe_payout_id: "po_1", amount: "1284.50", status: "paid", arrival_date: "2026-12-04", automatic: false, destination_last4: "6789", bank_account: null, bank_transaction: null },
    ],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const list = () => h.list!(ev({ query: { orgId: ORG } }));
const match = (transactionId: string) => h.match!(ev({ body: { orgId: ORG, transactionId, payoutId: "po" } }));
const unmatch = (transactionId: string) => h.unmatch!(ev({ query: { orgId: ORG, transactionId } }));
const reason = (p: Promise<any>) => p.then(() => null, (e) => e.data?.reason ?? null);
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;
const payout = () => state.db.stripe_payouts![0]!;

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireModule", async () => {});
  h.list = (await import("#core/server/api/org/money/payouts/index.get")).default;
  h.match = (await import("#core/server/api/org/bank/matches/payout.post")).default;
  h.unmatch = (await import("#core/server/api/org/bank/matches/payout.delete")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
  cap.ledger.length = 0;
});

describe("payout matches", () => {
  it("lists a payout with its candidates and confirms it", async () => {
    const [p] = (await list()).payouts;
    expect(p).toMatchObject({ accountName: "Account ••6789", matched: null });
    expect(p.candidates.map((c: any) => c.transactionId)).toEqual(["r1", "r2"]);
    expect(p.candidates[0]).not.toHaveProperty("name");

    await match("r1");
    expect(row("r1")).toMatchObject({ match_kind: "payout", payout: "po" });
    expect(payout()).toMatchObject({ bank_transaction: "r1", bank_account: "chk" });
    expect(cap.ledger.map((e) => e.event_type)).toEqual(["payout_matched"]);
    expect(await match("r1")).toMatchObject({ already: true });
    expect((await list()).payouts[0]).toMatchObject({ matched: { transactionId: "r1" }, candidates: [] });
  });

  it("refuses a row that does not fit, and a payout already on another row", async () => {
    expect(await reason(match("other"))).toBe("payout_not_candidate");
    // The savings account receives no payments, so it is no candidate.
    expect(await reason(match("sav"))).toBe("payout_not_candidate");
    expect(await reason(match("r2"))).toBe(null);
    expect(await reason(match("r1"))).toBe("payout_taken");
  });

  it("two rows matched to one payout at once: one match (4.12)", async () => {
    const results = await Promise.allSettled([match("r1"), match("r2")]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.data?.reason).toBe("payout_taken");
    const matched = state.db.bank_transactions!.filter((r) => r.match_kind === "payout");
    expect(matched).toHaveLength(1);
    expect(matched[0]).toMatchObject({ payout: "po", payout_key: "po" });
    expect(payout().bank_transaction).toBe(matched[0]!.id);
    expect(cap.ledger).toHaveLength(1);
    // Undone, the payout can be matched again.
    await unmatch(matched[0]!.id);
    expect(row(matched[0]!.id).payout_key).toBeNull();
    expect(await reason(match(matched[0]!.id === "r1" ? "r2" : "r1"))).toBe(null);
  });

  it("undoes, giving back the account the match set", async () => {
    await match("r1");
    expect(await unmatch("r1")).toMatchObject({ unmatched: true });
    expect(row("r1")).toMatchObject({ match_kind: "none", payout: null });
    expect(payout()).toMatchObject({ bank_transaction: null, bank_account: null });
  });

  it("lets a billing manager match, and refuses an owner", async () => {
    state.who = PERSONAS.owner;
    expect(await status(list())).toBe(403);
    expect(await status(match("r1"))).toBe(403);
    state.who = BILL;
    expect((await list()).canMatch).toBe(true);
    expect(await status(match("r1"))).toBe(200);
  });
});

describe("what Stripe holds on the list (spec-payout-clarity §5.1)", () => {
  const paid = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, status: "succeeded", method: null, amount: "100.00", net_amount: null, stripe_fee: "3.00", platform_fee: null,
    stripe_payment_intent_id: `pi_${id}`, stripe_charge_id: `ch_${id}`, available_on: "2020-01-01", date_created: "2020-01-01T12:00:00Z", payout: null, ...extra,
  });

  it("sums the payments less payouts, and reads an itemised payout as a sum", async () => {
    state.db.payment_transactions = [paid("t1", { payout: "po2" }), paid("t2", {})];
    state.db.stripe_payouts!.push({
      id: "po2", organization: ORG, stripe_payout_id: "po_2", amount: "97.00", status: "in_transit", arrival_date: "2020-01-05", automatic: true,
      destination_last4: "6789", bank_account: null, gross: "100.00", fees: "3.00", items_read_at: "2020-01-02T00:00:00Z", date_created: "2020-01-02T00:00:00Z",
    });
    const res = await h.list!(ev({ query: { orgId: ORG, held: "1" } }));
    expect(res.held).toMatchObject({ readyToSend: -1187.5, onItsWay: [{ amount: 97, accountName: "Account ••6789", arrivalDate: "2020-01-05" }] });
    expect(res.payouts.find((p: any) => p.id === "po2").sum).toMatchObject({ payments: 1, gross: 100, fees: 3 });
    expect((await list()).held).toBeUndefined();
  });
});
