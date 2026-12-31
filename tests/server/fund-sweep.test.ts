/**
 * The guided sweep end to end on fixture rows (docs/spec-fund-routing.md §6,
 * package 6.3): the card's number counts paid-out money, I Moved It makes one
 * proposed transfer, the bank's pair links to it instead of making a second,
 * approved and matched it is done on the bank's day, and the number is zero.
 * Then the other orders, no feed account, undoing the pair, the returned
 * payment, permissions and the demo.
 *
 * The money world is the shipped one (responsibilities-db + money-env): Ann
 * (Treasurer), Pat (President) and Sam (Secretary) sit on ORG's board; Ada is
 * an admin, Bob an owner, Mo a manager with Projects.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { fundBalances } from "#core/shared/funds/balances";
import { isBankMove } from "#core/shared/funds/bank-move";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const U = { pat: uuid(301), sam: uuid(302), mo: uuid(304) };
const M = { pat: uuid(311), sam: uuid(312), mo: uuid(314) };
const F = { op: uuid(701), res: uuid(702), roof: uuid(703) };
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  pat: { userId: U.pat, memberId: M.pat, office: "president" } as Who,
  sam: { userId: U.sam, memberId: M.sam, office: "secretary" } as Who,
  mo: { userId: U.mo, memberId: M.mo, grants: { projects: true } } as Who,
  bob: PERSONAS.owner,
  nobody: PERSONAS.nobody,
};

/** One online payment's share of a fund; `payout` is its Stripe payout's status. */
function online(id: string, fund: string, amount: string, payout: string | null, extra: Record<string, unknown> = {}) {
  return {
    id: `al-${id}-${fund.slice(-3)}`, organization: ORG, fund, kind: "payment", amount, date: "2026-12-01",
    member: { first_name: "Ann", last_name: "Lee" },
    transaction: { id, method: "online", payout: payout ? { status: payout } : null, deposit: null },
    ...extra,
  };
}

function db(): Db {
  const base = seed();
  const fund = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, status: "active", owner_visible: true, opening_balance: "0.00", ...extra });
  const account = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, name: id, mask: "0000", fund: null, receives_payments: false, status: "active", ...extra,
  });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, fund_routing: "sweep", timezone: "America/New_York" } : o
    ),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.pat, organization: ORG, user: U.pat, first_name: "Pat", last_name: "Park", status: "active" },
      { id: M.sam, organization: ORG, user: U.sam, first_name: "Sam", last_name: "Lee", status: "active" },
      { id: M.mo, organization: ORG, user: U.mo, first_name: "Mo", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: { projects: true } },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(321), hoa_member: M.pat, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(322), hoa_member: M.sam, title: "secretary", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    finance_funds: [
      fund(F.op, { name: "Operating", kind: "operating", sort: 0, date_created: "2026-01-01T00:00:00Z" }),
      fund(F.res, { name: "Reserve", kind: "reserve", sort: 1 }),
    ],
    bank_accounts: [
      account("chk", { name: "Operating checking", mask: "4321", receives_payments: true }),
      account("sav", { name: "Reserve savings", mask: "6789", fund: F.res }),
    ],
    bank_transactions: [],
    payment_allocations: [
      online("p1", F.op, "426.66", "paid"),
      online("p1", F.res, "106.67", "paid"),
      online("p2", F.res, "533.33", "paid", { date: "2026-12-02" }),
      // Still in Stripe: never asked for.
      online("p3", F.res, "200.00", "in_transit"),
      online("p4", F.res, "300.00", null),
      { ...online("p9", F.res, "999.00", "paid"), organization: OTHER },
    ],
    payment_deposits: [],
    payment_expenses: [],
    payment_transactions: [],
    stripe_payouts: [],
    payout_accounts: [],
    fund_transfers: [],
    money_approvals: [],
    money_approval_decisions: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let demo = false;
let quickbooks = false;
const h: Record<string, (e: any) => Promise<any>> = {};
const ROUTES = {
  sweep: "#core/server/api/org/funds/sweep/index.get",
  moved: "#core/server/api/org/funds/sweep/moved.post",
  transfer: "#core/server/api/org/bank/matches/transfer.post",
  unpair: "#core/server/api/org/bank/matches/transfer.delete",
  void: "#core/server/api/org/funds/transfers/[id]/void.post",
  decide: "#core/server/api/org/money/approvals/[id]/decide.post",
  between: "#core/server/api/org/funds/between.get",
  propose: "#core/server/api/org/funds/transfers/index.post",
  done: "#core/server/api/org/funds/transfers/[id]/done.post",
};

const as = (who: Who) => (state.who = who);
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const reason = (p: Promise<any>) => p.then(() => null, (e) => e.data?.reason ?? null);
const sweep = () => h.sweep!(ev({ query: { orgId: ORG } }));
const moved = (amountCents: number, fromFundId = F.op, toFundId = F.res) => h.moved!(ev({ body: { orgId: ORG, fromFundId, toFundId, amountCents } }));
const transfers = () => state.db.fund_transfers!;
const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;

/** The bank feed brings both sides of the move. */
function bankShows(amount = "640.00", out = "2026-12-10", inn = "2026-12-11") {
  const tx = (id: string, account: string, date: string, value: string) => ({
    id, organization: ORG, account, date, amount: value, name: id, pending: false, removed_at: null,
    match_kind: "none", deposit: null, transfer: null, expense: null, pair: null, matched_by: null, matched_at: null,
  });
  state.db.bank_transactions!.push(tx("out", "chk", out, `-${amount}`), tx("in", "sav", inn, amount));
}
const confirmPair = (kind?: string) => h.transfer!(ev({ body: { orgId: ORG, outId: "out", inId: "in", ...(kind ? { kind } : {}) } }));
async function approve(approvalId: string) {
  const back = state.who;
  for (const who of [WHO.pat, WHO.sam]) {
    as(who);
    await h.decide!(ev({ params: { id: approvalId }, body: { orgId: ORG, decision: "approve" } }));
  }
  as(back);
}

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  const funds = await import("#core/server/utils/funds");
  for (const [k, v] of Object.entries(funds)) vi.stubGlobal(k, v);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  vi.stubGlobal("requireModule", (await import("#core/server/utils/addons")).requireModule);
  vi.stubGlobal("requireAnyModule", (await import("#core/server/utils/addons")).requireAnyModule);
  vi.stubGlobal("fundsOnFor", async () => true);
  vi.stubGlobal("isDemoOrg", async () => demo);
  vi.stubGlobal("requireOurs", async () => {
    if (quickbooks) throw Object.assign(new Error("QuickBooks leads"), { statusCode: 409 });
  });
  for (const [k, path] of Object.entries(ROUTES)) h[k] = (await import(/* @vite-ignore */ path)).default;
});

beforeEach(() => {
  state.db = db();
  as(WHO.ann);
  demo = false;
  quickbooks = false;
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
  process.env.RECEIVABLES_FIELDS = "1";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T15:00:00Z"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  process.env.RECEIVABLES_FIELDS = "0";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the whole flow", () => {
  it("$640.00 paid out → one proposed transfer → the bank's pair links to it → done → nothing owed", async () => {
    const before = await sweep();
    expect(before).toMatchObject({ routing: "sweep", canMove: true, demo: false });
    expect(before.items).toHaveLength(1);
    expect(before.items[0]).toMatchObject({
      fundName: "Reserve", fromAccount: "Operating checking ••4321", toAccount: "Reserve savings ••6789", needsAccount: false,
      moveCents: 64000, since: "2026-12-01", waiting: null,
    });
    expect(before.items[0].payments.map((p: any) => p.cents)).toEqual([10667, 53333]);
    expect(transfers()).toHaveLength(0);

    const first = await moved(64000);
    expect(first.already).toBe(false);
    expect(transfers()).toHaveLength(1);
    expect(transfers()[0]).toMatchObject({
      organization: ORG, from_fund: F.op, to_fund: F.res, amount: 640, status: "proposed", source: "manual", kind: "bank_move", date: "2026-12-09",
      from_account: "chk", to_account: "sav", proposed_by: WHO.ann.userId, approval: first.transfer.approval,
      reason: "Reserve's share of 2 payments since Dec 1. Moved at the bank Dec 9.",
    });
    expect(cap.notices).toHaveLength(1);

    // A second click makes nothing new.
    expect(await moved(64000)).toMatchObject({ already: true, transfer: { id: transfers()[0]!.id } });
    expect(transfers()).toHaveLength(1);
    expect(state.db.money_approvals).toHaveLength(1);
    expect(cap.notices).toHaveLength(1);
    expect((await sweep()).items[0]).toMatchObject({ moveCents: 0, waiting: { amountCents: 64000, movedOn: "2026-12-09", stage: "bank" } });

    bankShows();
    const matched = await confirmPair();
    expect(matched).toMatchObject({ already: false, transfer: { id: transfers()[0]!.id } });
    expect(transfers()).toHaveLength(1);
    expect(state.db.money_approvals).toHaveLength(1);
    expect(row("out")).toMatchObject({ match_kind: "transfer", transfer: transfers()[0]!.id, pair: "in" });
    expect(row("in")).toMatchObject({ match_kind: "transfer", transfer: transfers()[0]!.id, pair: "out" });
    // A double click on the pair answers the same.
    expect(await confirmPair()).toMatchObject({ already: true, transfer: { id: transfers()[0]!.id } });
    expect((await sweep()).items[0].waiting.stage).toBe("approval");

    await approve(first.transfer.approval);
    expect(transfers()[0]).toMatchObject({ status: "done", date: "2026-12-11" });
    expect(cap.ledger.filter((e) => e.event_type === "fund_transfer_done")).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ seen_at_bank: "2026-12-11" }) }),
    ]);
    expect((await sweep()).items).toEqual([]);
    // 8.3: the done move is a bank move, so no fund balance counts it a second time.
    expect(isBankMove(transfers()[0]!)).toBe(true);
    const moves = fundBalances({ coveredFees: [], loans: [], funds: state.db.finance_funds as never, allocations: state.db.payment_allocations as never, expenses: [], transfers: transfers() as never });
    expect(moves.map((b) => [b.fundId, b.transfersIn, b.transfersOut])).toEqual(expect.arrayContaining([[F.op, 0, 0], [F.res, 0, 0]]));
  });

  it("approved first, the pair finishes it, dated by the bank", async () => {
    const r = await moved(64000);
    await approve(r.transfer.approval);
    expect(transfers()[0]).toMatchObject({ status: "approved", date: "2026-12-09" });
    expect((await sweep()).items[0].waiting.stage).toBe("bank");

    bankShows();
    await confirmPair();
    expect(transfers()).toHaveLength(1);
    expect(transfers()[0]).toMatchObject({ status: "done", date: "2026-12-11" });
    expect(cap.ledger.filter((e) => e.event_type === "fund_transfer_done")).toHaveLength(1);
    expect((await sweep()).items).toEqual([]);
  });

  it("a pair of another amount is its own transfer, and the recorded move keeps waiting", async () => {
    await moved(64000);
    bankShows("500.00");
    expect(await reason(confirmPair())).toBe("kind_needed");
    expect(transfers()).toHaveLength(1);
    await confirmPair("fund_move");
    expect(transfers().map((t) => [t.source, t.kind, t.amount])).toEqual([["manual", "bank_move", 640], ["bank_pair", "fund_move", 500]]);
  });

  it("a pair nobody recorded, confirmed as Reserve's own money: once approved nothing is owed and no balance moved", async () => {
    bankShows();
    const r = await confirmPair("bank_move");
    expect((await sweep()).items[0]).toMatchObject({ moveCents: 0, waiting: { amountCents: 64000, stage: "approval" } });
    await approve(r.approval.id);
    expect(transfers()).toEqual([expect.objectContaining({ source: "bank_pair", kind: "bank_move", status: "done", date: "2026-12-11" })]);
    expect((await sweep()).items).toEqual([]);
    expect(cap.ledger.find((e) => e.event_type === "fund_transfer_done")!.summary).toMatch(/^\$640\.00 moved between banks, from Operating to Reserve, seen at the bank/);
  });

  it("confirmed as new money: the sweep still asks for the share", async () => {
    bankShows();
    const r = await confirmPair("fund_move");
    await approve(r.approval.id);
    expect(transfers()[0]).toMatchObject({ kind: "fund_move", status: "done" });
    expect((await sweep()).items[0]).toMatchObject({ moveCents: 64000, waiting: null });
  });

  it("with no account for the fund, approval finishes it, unconfirmed", async () => {
    state.db.bank_accounts = state.db.bank_accounts!.filter((a) => a.id !== "sav");
    expect((await sweep()).items[0]).toMatchObject({ needsAccount: true, toAccount: null });
    const r = await moved(64000);
    expect(transfers()[0]).toMatchObject({ from_account: "chk", to_account: null });
    await approve(r.transfer.approval);
    expect(transfers()[0]).toMatchObject({ status: "done", date: "2026-12-09" });
    const [entry] = cap.ledger.filter((e) => e.event_type === "fund_transfer_done");
    expect(entry.payload.seen_at_bank).toBeUndefined();
    expect((await sweep()).items).toEqual([]);
  });

  it("undoing the pair keeps the recorded move; withdrawing the move releases its rows", async () => {
    await moved(64000);
    bankShows();
    await confirmPair();
    expect(await h.unpair!(ev({ query: { orgId: ORG, transactionId: "out" } }))).toMatchObject({ unpaired: true, voided: false });
    expect(transfers()[0]!.status).toBe("proposed");
    expect([row("out").match_kind, row("in").match_kind]).toEqual(["none", "none"]);

    await confirmPair();
    await h.void!(ev({ params: { id: transfers()[0]!.id }, body: { orgId: ORG } }));
    expect(transfers()[0]!.status).toBe("void");
    expect(row("out").match_kind).toBe("none");
    expect((await sweep()).items[0]).toMatchObject({ moveCents: 64000, waiting: null });
  });

  it("asking for more than is owed is refused; asking for what the card showed is recorded", async () => {
    expect(await reason(moved(64001))).toBe("amount_changed");
    state.db.payment_allocations!.push(online("p5", F.res, "10.00", "paid"));
    await moved(64000);
    expect(transfers()).toEqual([expect.objectContaining({ amount: 640 })]);
  });

  it("never Reserve → Operating; a closed fund's returned payment is the one exception", async () => {
    expect(await reason(moved(1000, F.res, F.op))).toBe("nothing_to_move");

    state.db.finance_funds!.push({ id: F.roof, organization: ORG, name: "Roof assessment", kind: "special_assessment", status: "closed", sort: 2, opening_balance: "0.00" });
    state.db.payment_allocations!.push(
      online("r1", F.roof, "230.00", "paid"),
      online("r1", F.roof, "-230.00", "paid", { id: "al-r1-back", kind: "refund", date: "2026-12-05" })
    );
    transfers().push({ id: "swept", organization: ORG, from_fund: F.op, to_fund: F.roof, amount: "230.00", status: "done", date: "2026-12-03", source: "manual", kind: "bank_move", from_account: null, to_account: null });
    const item = (await sweep()).items.find((i: any) => i.fundId === F.roof);
    expect(item).toMatchObject({ reason: "returned_payment", fromFundId: F.roof, toFundId: F.op, moveCents: 23000 });
    await moved(23000, F.roof, F.op);
    expect(transfers().at(-1)).toMatchObject({ from_fund: F.roof, to_fund: F.op, status: "proposed", amount: 230, reason: expect.stringMatching(/^A returned payment/) });
    expect(isBankMove(transfers().at(-1)!)).toBe(true);
  });
});

describe("who", () => {
  it("owners never, signed out 401; a manager with the billing grant may record a move but does not read the list; Projects alone may do neither", async () => {
    as(WHO.bob);
    expect(await status(sweep())).toBe(403);
    expect(await status(moved(64000))).toBe(403);
    as(WHO.nobody);
    expect(await status(sweep())).toBe(401);
    expect(await status(moved(64000))).toBe(401);
    expect(transfers()).toHaveLength(0);
    as(WHO.mo);
    expect(await status(sweep())).toBe(403);
    expect(await status(moved(64000))).toBe(403);
    expect(transfers()).toHaveLength(0);
    as({ ...WHO.mo, grants: { billing: true } } as typeof WHO.mo);
    expect(await status(sweep())).toBe(403);
    expect(await status(moved(64000))).toBe(200);
  });

  it("the demo reads and writes nothing; QuickBooks leading refuses the write", async () => {
    demo = true;
    expect(await sweep()).toMatchObject({ demo: true, items: [expect.objectContaining({ moveCents: 64000 })] });
    expect(await reason(moved(64000))).toBe("demo");
    demo = false;
    quickbooks = true;
    expect(await status(moved(64000))).toBe(409);
    expect(transfers()).toHaveLength(0);
    expect(state.db.money_approvals).toHaveLength(0);
  });
});

/** The Transfers screen (docs/plan-payment-options.md §3.4, T.2): the same read as the sweep, both directions, and loans. */
describe("the Transfers screen", () => {
  const between = () => h.between!(ev({ query: { orgId: ORG } }));
  const propose = (over: Record<string, unknown>) =>
    h.propose!(ev({ body: { orgId: ORG, transfer: { from_fund: F.op, to_fund: F.res, amount: 640, reason: "Move it", kind: "bank_move", ...over } } }));
  const doneIt = (id: string) => h.done!(ev({ params: { id }, body: { orgId: ORG } }));
  afterEach(() => {
    delete process.env.PAYMENT_OPTIONS;
  });

  it("shows paid-out money only, marks it covered once proposed, and drops the line when done", async () => {
    const first = await between();
    expect(first.lines).toEqual([
      expect.objectContaining({ from: F.op, to: F.res, amountCents: 64000, uncoveredCents: 64000, fromAccount: "Operating checking ••4321", toAccount: "Reserve savings ••6789" }),
    ]);
    expect(JSON.stringify(first)).not.toContain("Ann Lee");

    const p = await propose({});
    expect((await between()).lines[0]).toMatchObject({ coveredCents: 64000, uncoveredCents: 0 });

    await approve(p.approval.id);
    await doneIt(p.transfer.id);
    expect((await between()).lines).toEqual([]);
  });

  it("shows the other direction too: a reserve account holding Operating's money", async () => {
    state.db.payment_allocations = [
      online("p5", F.op, "75.00", null, { transaction: { id: "p5", method: "zelle", payout: null, deposit: { id: "d1", status: "closed" } } }),
    ];
    state.db.payment_deposits = [{ id: "d1", organization: ORG, bank_account: "sav", status: "closed" }];
    state.db.payment_transactions = [];
    expect((await between()).lines).toEqual([expect.objectContaining({ from: F.res, to: F.op, amountCents: 7500 })]);
  });

  it("a manager with the billing grant reads it and may move; Projects alone, an owner and a signed-out caller may not", async () => {
    as(WHO.mo);
    expect(await status(between())).toBe(403);
    as({ ...WHO.mo, grants: { billing: true } } as typeof WHO.mo);
    expect(await between()).toMatchObject({ canMove: true });
    as(WHO.bob);
    expect(await status(between())).toBe(403);
    as(WHO.nobody);
    expect(await status(between())).toBe(401);
  });

  it("loans and repayments are refused until the fields exist", async () => {
    expect(await status(propose({ kind: "fund_move", is_loan: true, repay_by: "2027-06-30" }))).toBe(503);
    expect(transfers()).toHaveLength(0);
    expect(await between()).toMatchObject({ loansOn: false, loans: [] });
  });

  it("a loan is listed until repaid, and a repayment past what is owed is refused", async () => {
    process.env.PAYMENT_OPTIONS = "1";
    const loan = { from_fund: F.res, to_fund: F.op, amount: 500, kind: "fund_move", is_loan: true };
    expect(await status(propose(loan))).toBe(400);
    expect(await status(propose({ ...loan, repay_by: "2026-01-01" }))).toBe(400);
    const p = await propose({ ...loan, repay_by: "2027-06-30" });
    await approve(p.approval.id);
    await doneIt(p.transfer.id);
    expect((await between()).loans).toEqual([
      expect.objectContaining({ id: p.transfer.id, lenderName: "Reserve", borrowerName: "Operating", outstandingCents: 50000, repayBy: "2027-06-30", overdue: false }),
    ]);

    const back = { from_fund: F.op, to_fund: F.res, kind: "fund_move", repays: p.transfer.id };
    expect(await status(propose({ ...back, amount: 501 }))).toBe(400);
    expect(await status(propose({ ...back, amount: 500, from_fund: F.res, to_fund: F.op }))).toBe(400);
    const r = await propose({ ...back, amount: 500 });
    expect((await between()).loans[0]).toMatchObject({ pendingCents: 50000 });
    expect(await status(propose({ ...back, amount: 1 }))).toBe(400);
    await approve(r.approval.id);
    await doneIt(r.transfer.id);
    expect((await between()).loans[0]).toMatchObject({ outstandingCents: 0 });
  });
});
