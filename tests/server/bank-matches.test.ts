/**
 * Bank matches (docs/spec-bank-accounts.md §3, §4, Decided 4): proposals on
 * read, a deposit matched and unmatched, a transfer pair confirmed into a
 * `bank_pair` transfer with its approval, decided into done with the bank's
 * date, a same-fund pair with no transfer, double clicks, org scoping, and a
 * 409 before the bank schema.
 *
 * The money world is the shipped one (responsibilities-db + money-env): the
 * board of ORG is Ann (Treasurer), Pat (President), Sam (Secretary) and Dee
 * (Director); Ada is an admin, Bob an owner, Bill a manager with `billing`.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const U = { pat: uuid(301), sam: uuid(302), dee: uuid(303), bill: uuid(304) };
const M = { pat: uuid(311), sam: uuid(312), dee: uuid(313), bill: uuid(314) };
const F = { op: uuid(701), res: uuid(702), theirs: uuid(705) };
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  pat: { userId: U.pat, memberId: M.pat, office: "president" } as Who,
  sam: { userId: U.sam, memberId: M.sam, office: "secretary" } as Who,
  bill: { userId: U.bill, memberId: M.bill, grants: { billing: true } } as Who,
  bob: PERSONAS.owner,
  nobody: PERSONAS.nobody,
};

function db(): Db {
  const base = seed();
  const fund = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, status: "active", owner_visible: true, opening_balance: "0.00", ...extra });
  const account = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, connection: "c-demo", name: id, mask: "0000", subtype: "checking", fund: null, owner_visible: true, receives_payments: false, status: "active", ...extra,
  });
  const tx = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, account: "chk", external_id: `t-${id}`, date: "2026-12-01", amount: "-1.00", name: id, merchant: null, category_hint: null,
    pending: false, removed_at: null, match_kind: "none", deposit: null, transfer: null, expense: null, pair: null, matched_by: null, matched_at: null, note: null, ...extra,
  });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" } } : o)),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.pat, organization: ORG, user: U.pat, first_name: "Pat", last_name: "Park", status: "active" },
      { id: M.sam, organization: ORG, user: U.sam, first_name: "Sam", last_name: "Lee", status: "active" },
      { id: M.bill, organization: ORG, user: U.bill, first_name: "Bill", last_name: "Books", status: "active", role: ROLE.pm, manager_permissions: { billing: true } },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(321), hoa_member: M.pat, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(322), hoa_member: M.sam, title: "secretary", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    finance_funds: [
      fund(F.op, { name: "Operating", kind: "operating", sort: 0, date_created: "2026-01-01T00:00:00Z" }),
      fund(F.res, { name: "Reserve", kind: "reserve", sort: 1, owner_visible: false }),
      { ...fund(F.theirs, { name: "Theirs", kind: "operating" }), organization: OTHER },
    ],
    bank_accounts: [
      account("chk", { name: "Operating checking", mask: "1234", receives_payments: true }),
      account("sav", { name: "Reserve savings", mask: "5678", subtype: "savings", fund: F.res }),
      account("petty", { name: "Petty cash", mask: "4321" }),
      account("card", { name: "Card", mask: "9999", status: "hidden" }),
      { ...account("theirs", { name: "Their account" }), organization: OTHER },
    ],
    bank_transactions: [
      tx("out1", { date: "2026-12-03", amount: "-5000.00", name: "Transfer to savings" }),
      tx("in1", { account: "sav", date: "2026-12-05", amount: "5000.00", name: "Transfer from checking" }),
      tx("out2", { date: "2026-11-20", amount: "-75.00", name: "To petty cash", category_hint: "TRANSFER_OUT" }),
      tx("in2", { account: "petty", date: "2026-11-20", amount: "75.00", name: "Online transfer" }),
      tx("dep", { date: "2026-12-06", amount: "4310.00", name: "Branch deposit" }),
      tx("exp", { date: "2026-11-10", amount: "-120.00", name: "Lawn Co" }),
      tx("pend", { date: "2026-12-06", amount: "-5000.00", pending: true }),
      tx("gone", { date: "2026-12-06", amount: "5000.00", account: "petty", removed_at: "2026-12-07T00:00:00Z" }),
      tx("hid", { account: "card", date: "2026-11-20", amount: "-75.00" }),
      { ...tx("t-theirs", { amount: "5000.00", date: "2026-12-04" }), organization: OTHER, account: "theirs" },
    ],
    payment_deposits: [
      { id: "dep1", organization: ORG, status: "closed", deposit_date: "2026-12-04", bank_total: "4310.00", bank_account: null, reference: "Slip 9" },
      { id: "dep-open", organization: ORG, status: "open", deposit_date: null, bank_total: null, bank_account: null },
      { id: "dep-theirs", organization: OTHER, status: "closed", deposit_date: "2026-12-04", bank_total: "4310.00", bank_account: null },
    ],
    payment_transactions: [
      { id: "p1", organization: ORG, deposit: "dep1", status: "succeeded", amount: "4000.00" },
      { id: "p2", organization: ORG, deposit: "dep1", status: "succeeded", amount: "310.00" },
    ],
    payment_expenses: [
      { id: "e-120", organization: ORG, fund: null, status: "paid", title: "Mowing", vendor: "Lawn Co", amount: "120.00", paid_date: "2026-11-08" },
      { id: "e-theirs", organization: OTHER, fund: null, status: "paid", title: "Theirs", vendor: null, amount: "120.00", paid_date: "2026-11-08" },
    ],
    fund_transfers: [],
    money_approvals: [],
    money_approval_decisions: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const ROUTES = {
  matches: "#core/server/api/org/bank/matches/index.get",
  deposit: "#core/server/api/org/bank/matches/deposit.post",
  undeposit: "#core/server/api/org/bank/matches/deposit.delete",
  transfer: "#core/server/api/org/bank/matches/transfer.post",
  unpair: "#core/server/api/org/bank/matches/transfer.delete",
  void: "#core/server/api/org/funds/transfers/[id]/void.post",
  decide: "#core/server/api/org/money/approvals/[id]/decide.post",
  done: "#core/server/api/org/funds/transfers/[id]/done.post",
};

const as = (who: Who) => (state.who = who);
const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;
const status = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const reason = (p: Promise<any>) => p.then(() => null, (e) => e.data?.reason ?? null);
const matches = (orgId = ORG) => h.matches!(ev({ query: { orgId } }));
const matchDeposit = (transactionId: string, depositId: string, orgId = ORG) => h.deposit!(ev({ body: { orgId, transactionId, depositId } }));
const unmatchDeposit = (transactionId: string) => h.undeposit!(ev({ query: { orgId: ORG, transactionId } }));
const confirmPair = (outId: string, inId: string, extra: Record<string, unknown> = {}) => h.transfer!(ev({ body: { orgId: ORG, outId, inId, ...extra } }));
/** What whoever confirms answers (K-1): a contribution to reserves. */
const NEW_MONEY = { kind: "fund_move" };
const unpair = (transactionId: string) => h.unpair!(ev({ query: { orgId: ORG, transactionId } }));
const decide = (approvalId: string, decision: "approve" | "reject") => h.decide!(ev({ params: { id: approvalId }, body: { orgId: ORG, decision } }));

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  const funds = await import("#core/server/utils/funds");
  for (const [k, v] of Object.entries(funds)) vi.stubGlobal(k, v);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  vi.stubGlobal("requireModule", (await import("#core/server/utils/addons")).requireModule);
  vi.stubGlobal("requireAnyModule", (await import("#core/server/utils/addons")).requireAnyModule);
  vi.stubGlobal("fundsOnFor", async () => true);
  for (const [k, path] of Object.entries(ROUTES)) h[k] = (await import(/* @vite-ignore */ path)).default;
});

beforeEach(() => {
  state.db = db();
  as(WHO.admin);
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
  process.env.RECEIVABLES_FIELDS = "1";
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  process.env.RECEIVABLES_FIELDS = "0";
  vi.restoreAllMocks();
});

describe("GET bank/matches: proposals on read (§4, §5)", () => {
  it("the books view: transfer pairs with their funds, the deposit by bank total, the expense candidate; nothing is written", async () => {
    as(WHO.ann);
    const r = await matches();
    expect(r.transfers.map((p: any) => [p.out.id, p.in.id, p.amount, p.sameFund])).toEqual([
      ["out2", "in2", 75, true],
      ["out1", "in1", 5000, false],
    ]);
    expect(r.transfers[1]).toMatchObject({ days: 2, fromFund: { id: F.op, name: "Operating" }, toFund: { id: F.res, name: "Reserve" } });
    expect(r.deposits).toEqual([
      expect.objectContaining({ transaction: expect.objectContaining({ id: "dep" }), deposit: expect.objectContaining({ id: "dep1", bankTotal: 4310, total: 4310 }), on: "bank_total", days: 2 }),
    ]);
    expect(r.expenses).toEqual([expect.objectContaining({ transaction: expect.objectContaining({ id: "exp" }), candidates: [expect.objectContaining({ id: "e-120", days: 2 })] })]);
    // Pending, removed, hidden and another community's rows propose nothing.
    expect(JSON.stringify(r)).not.toMatch(/"(pend|gone|hid|t-theirs|e-theirs|dep-theirs)"/);
    expect(cap.ledger).toEqual([]);
  });

  it("with PAYMENT_OPTIONS off, no payer suggestions and no payee-memory read: the desk is today's", async () => {
    state.db.bank_transactions!.push({ ...state.db.bank_transactions![0]!, id: "zel", external_id: "t-zel", date: "2026-12-08", amount: "350.00", name: "Zelle payment from PAT PARK" });
    const r = await matches();
    expect(r.payers).toEqual([]);
    expect(fake.calls.some((c: unknown) => JSON.stringify(c).includes('"payment_names"'))).toBe(false);
  });

  it("a manager with billing gets the deposit candidates only, without the feed's names; an owner gets 403", async () => {
    as(WHO.bill);
    const r = await matches();
    expect(r.transfers).toEqual([]);
    expect(r.expenses).toEqual([]);
    expect(r.deposits).toHaveLength(1);
    expect(r.deposits[0].transaction).toEqual({ id: "dep", account: "chk", accountName: "Operating checking ••1234", date: "2026-12-06", amount: 4310 });
    as(WHO.bob);
    expect(await status(matches())).toBe(403);
    as(WHO.nobody);
    expect(await status(matches())).toBe(401);
  });

  it("no deposits before the receivables schema; 404 below Track; 409 before the bank schema", async () => {
    process.env.RECEIVABLES_FIELDS = "0";
    expect((await matches()).deposits).toEqual([]);
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules = { finance_level: "collect" };
    expect(await status(matches())).toBe(404);
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules = { finance_level: "track" };
    process.env.RECEIVABLES_FIELDS = "1";
    const real = (globalThis as any).getTypedDirectus;
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async (op: any) => {
        if (String(op.collection ?? "").startsWith("bank_")) throw Object.assign(new Error("forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });
        return real().request(op);
      },
    }));
    try {
      expect(await reason(matches())).toBe("bank_not_available");
      expect(await reason(confirmPair("out1", "in1"))).toBe("bank_not_available");
      expect(await reason(matchDeposit("dep", "dep1"))).toBe("bank_not_available");
    } finally {
      vi.stubGlobal("getTypedDirectus", real);
    }
  });
});

describe("POST bank/matches/transfer: a confirmed pair goes proposed → approved → done (Decided 4)", () => {
  it("different funds: a bank_pair transfer and its approval; approved, it is done on the bank's day with no record step", async () => {
    as(WHO.ann);
    const r = await confirmPair("out1", "in1", NEW_MONEY);
    expect(r.already).toBe(false);
    const [t] = state.db.fund_transfers!;
    expect(t).toMatchObject({
      organization: ORG, from_fund: F.op, to_fund: F.res, amount: 5000, status: "proposed", source: "bank_pair", kind: "fund_move", from_account: "chk", to_account: "sav",
      proposed_by: WHO.ann.userId, approval: r.approval.id, reason: "Bank transfer from Operating checking ••1234 to Reserve savings ••5678.",
    });
    expect(r.approval).toMatchObject({ state: "pending" });
    expect(row("out1")).toMatchObject({ match_kind: "transfer", transfer: t!.id, pair: "in1", matched_by: WHO.ann.userId });
    expect(row("in1")).toMatchObject({ match_kind: "transfer", transfer: t!.id, pair: "out1" });
    // The approvers are told; whoever confirmed is not one of them.
    expect(cap.notices).toHaveLength(1);
    expect(cap.notices[0].recipientUserIds).not.toContain(WHO.ann.userId);

    // A double click answers the same and writes nothing.
    const again = await confirmPair("out1", "in1", NEW_MONEY);
    expect(again).toMatchObject({ already: true, transfer: { id: t!.id }, approval: { id: r.approval.id } });
    expect(state.db.fund_transfers).toHaveLength(1);
    expect(state.db.money_approvals).toHaveLength(1);

    // The confirmer cannot decide it.
    expect(await status(decide(r.approval.id, "approve"))).toBe(403);
    as(WHO.pat);
    expect(await decide(r.approval.id, "approve")).toMatchObject({ state: "pending" });
    expect(t).toMatchObject({ status: "proposed" });
    as(WHO.sam);
    expect(await decide(r.approval.id, "approve")).toMatchObject({ state: "approved" });
    expect(t).toMatchObject({ status: "done", date: "2026-12-05" });
    const entry = cap.ledger.find((e) => e.event_type === "fund_transfer_done");
    expect(entry).toMatchObject({ visibility: "board", payload: { transfer_id: t!.id, seen_at_bank: "2026-12-05" } });
    expect(entry.summary).toBe("$5,000.00 moved from Operating to Reserve, seen at the bank on Dec 5, 2026: Bank transfer from Operating checking ••1234 to Reserve savings ••5678. Approved by Pat Park (President) and Sam Lee (Secretary).");
    const outcome = cap.notices.at(-1);
    expect(outcome.message).toMatch(/recorded done on Dec 5, 2026/);

    // Nothing left to record.
    expect(await status(h.done!(ev({ params: { id: t!.id }, body: { orgId: ORG } })))).toBe(409);
  });

  it("a pair nobody recorded needs the answer; the list offers the likely one", async () => {
    as(WHO.ann);
    const offered = async () => (await matches()).transfers.find((p: any) => p.out.id === "out1");
    expect(await offered()).toMatchObject({ recorded: null, likelyKind: "fund_move" });
    expect((await matches()).transfers.find((p: any) => p.sameFund)).toMatchObject({ recorded: null, likelyKind: null });
    state.db.payment_allocations = [
      { id: "al", organization: ORG, fund: F.res, kind: "payment", amount: "5000.00", date: "2026-12-01", member: null, transaction: { id: "p1", method: "online", payout: { status: "paid" }, deposit: null } },
    ];
    expect(await offered()).toMatchObject({ likelyKind: "bank_move" });

    expect(await reason(confirmPair("out1", "in1"))).toBe("kind_needed");
    expect(await reason(confirmPair("out1", "in1", { kind: "loan" }))).toBe("bad_pair");
    expect(state.db.fund_transfers).toEqual([]);
    expect(row("out1").match_kind).toBe("none");
  });

  it.each([["proposed"], ["approved"], ["done"]])("a transfer entered by hand and %s: its pair links to it, keeps its kind, and makes no second one", async (was) => {
    state.db.money_approvals = [{ id: "ap", organization: ORG, kind: "transfer", transfer: "hand", state: was === "proposed" ? "pending" : "approved", round: 1, requested_by: WHO.ann.userId, excluded: [] }];
    state.db.fund_transfers = [{
      id: "hand", organization: ORG, from_fund: F.op, to_fund: F.res, amount: "5000.00", reason: "Annual contribution", status: was, source: "manual", kind: "fund_move",
      date: was === "done" ? "2026-12-04" : null, date_created: "2026-11-20T10:00:00Z", approval: "ap", from_account: null, to_account: null,
    }];
    as(WHO.ann);
    expect((await matches()).transfers.find((p: any) => p.out.id === "out1")).toMatchObject({ recorded: "hand", likelyKind: null });
    expect(await confirmPair("out1", "in1")).toMatchObject({ transfer: { id: "hand" } });
    expect(state.db.fund_transfers).toHaveLength(1);
    // The bank's day finishes an approved one; one recorded by hand keeps its own; a proposed one waits for the board.
    expect(state.db.fund_transfers![0]).toMatchObject({ kind: "fund_move", status: was === "proposed" ? "proposed" : "done", date: { proposed: null, approved: "2026-12-05", done: "2026-12-04" }[was as "done"] });
    if (was !== "proposed") return;

    // A wrong pair undone leaves the transfer as it was, so the right one still finds it.
    const before = { ...state.db.fund_transfers![0] };
    expect(await unpair("out1")).toMatchObject({ unpaired: true, voided: false });
    expect(state.db.fund_transfers![0]).toEqual(before);
    expect(before).toMatchObject({ from_account: null, to_account: null });
    await confirmPair("out1", "in1");
    as(WHO.pat);
    await decide("ap", "approve");
    as(WHO.sam);
    await decide("ap", "approve");
    expect(state.db.fund_transfers).toEqual([expect.objectContaining({ id: "hand", status: "done", date: "2026-12-05", kind: "fund_move" })]);
  });

  it("a manual transfer still waits to be recorded done", async () => {
    as(WHO.ann);
    const r = await confirmPair("out1", "in1", NEW_MONEY);
    state.db.fund_transfers![0]!.source = "manual";
    // Entered by hand: no bank rows are linked to it.
    for (const id of ["out1", "in1"]) Object.assign(row(id), { match_kind: "none", transfer: null });
    as(WHO.pat);
    await decide(r.approval.id, "approve");
    as(WHO.sam);
    await decide(r.approval.id, "approve");
    expect(state.db.fund_transfers![0]).toMatchObject({ status: "approved" });
    expect(cap.ledger.some((e) => e.event_type === "fund_transfer_done")).toBe(false);
  });

  it("the same fund on both sides: the rows are paired, with no transfer and no approval", async () => {
    as(WHO.ann);
    const r = await confirmPair("out2", "in2");
    expect(r).toMatchObject({ transfer: null, approval: null, already: false });
    expect(row("out2")).toMatchObject({ match_kind: "transfer", transfer: null, pair: "in2" });
    expect(row("in2")).toMatchObject({ match_kind: "transfer", transfer: null, pair: "out2" });
    expect(state.db.fund_transfers).toEqual([]);
    expect(state.db.money_approvals).toEqual([]);
    expect(await confirmPair("out2", "in2")).toMatchObject({ already: true });
  });

  it("refuses rows that are not a pair, matched, pending, removed, hidden or another community's; and callers without money:enter", async () => {
    expect(await reason(confirmPair("out1", "out1"))).toBe("bad_pair");
    expect(await reason(confirmPair("out1", "dep"))).toBe("bad_pair");
    expect(await reason(confirmPair("in1", "out1"))).toBe("bad_pair");
    expect(await reason(confirmPair("pend", "in1"))).toBe("row_pending");
    expect(await reason(confirmPair("out1", "gone"))).toBe("row_removed");
    expect(await reason(confirmPair("hid", "in2"))).toBe("not_found");
    expect(await reason(confirmPair("out1", "t-theirs"))).toBe("not_found");
    await confirmPair("out2", "in2");
    expect(await reason(confirmPair("out1", "in2"))).toBe("already_matched");
    state.db.bank_transactions!.push({ ...row("in1"), id: "in1b", account: "chk", date: "2026-12-04" });
    expect(await reason(confirmPair("out1", "in1b"))).toBe("bad_pair");
    for (const who of [WHO.bill, WHO.bob]) {
      as(who);
      expect(await status(confirmPair("out1", "in1"))).toBe(403);
    }
    expect(state.db.fund_transfers).toEqual([]);
  });
});

describe("a bank pair that does not happen gives its rows back (review, Phase 4)", () => {
  const unmatched = { match_kind: "none", transfer: null, pair: null, matched_by: null, matched_at: null };

  it("rejected: the transfer is rejected and both rows go back to the feed, to be paired again", async () => {
    as(WHO.ann);
    const r = await confirmPair("out1", "in1", NEW_MONEY);
    as(WHO.pat);
    await decide(r.approval.id, "reject");
    if (state.db.fund_transfers![0]!.status === "proposed") {
      as(WHO.sam);
      await decide(r.approval.id, "reject");
    }
    expect(state.db.fund_transfers![0]).toMatchObject({ status: "rejected" });
    expect(row("out1")).toMatchObject(unmatched);
    expect(row("in1")).toMatchObject(unmatched);
    as(WHO.ann);
    expect((await matches()).transfers.map((p: any) => p.out.id)).toContain("out1");
  });

  it("voided through the funds route: the rows go back", async () => {
    as(WHO.ann);
    const r = await confirmPair("out1", "in1", NEW_MONEY);
    expect(await h.void!(ev({ params: { id: r.transfer.id }, body: { orgId: ORG } }))).toEqual({ voided: true });
    expect(row("out1")).toMatchObject(unmatched);
    expect(row("in1")).toMatchObject(unmatched);
  });

  it("DELETE bank/matches/transfer: undecided, the transfer is voided with its approval; a same-fund pair just unpairs; a double click writes nothing", async () => {
    as(WHO.ann);
    const r = await confirmPair("out1", "in1", NEW_MONEY);
    expect(await unpair("in1")).toMatchObject({ unpaired: true, voided: true, transaction: { id: "in1", match_kind: "none" } });
    expect(state.db.fund_transfers![0]).toMatchObject({ status: "void" });
    expect(state.db.money_approvals!.find((a) => a.id === r.approval.id)).toMatchObject({ state: "superseded" });
    expect(row("out1")).toMatchObject(unmatched);
    expect(row("in1")).toMatchObject(unmatched);
    expect(await unpair("in1")).toMatchObject({ unpaired: false });

    await confirmPair("out2", "in2");
    expect(await unpair("out2")).toMatchObject({ unpaired: true, voided: false });
    expect(row("out2")).toMatchObject(unmatched);
    expect(row("in2")).toMatchObject(unmatched);
  });

  it("DELETE bank/matches/transfer refuses once anyone has decided, and once the transfer is done; callers without money:enter get 403", async () => {
    as(WHO.ann);
    const r = await confirmPair("out1", "in1", NEW_MONEY);
    as(WHO.pat);
    await decide(r.approval.id, "approve");
    as(WHO.ann);
    expect(await reason(unpair("out1"))).toBe("transfer_decided");
    as(WHO.sam);
    await decide(r.approval.id, "approve");
    as(WHO.ann);
    expect(await reason(unpair("out1"))).toBe("transfer_done");
    expect(row("out1")).toMatchObject({ match_kind: "transfer" });
    for (const who of [WHO.bill, WHO.bob]) {
      as(who);
      expect(await status(unpair("out1"))).toBe(403);
    }
  });
});

describe("POST/DELETE bank/matches/deposit (§4)", () => {
  it("links the row and the deposit, gives the deposit its account, and writes deposit_matched without a household", async () => {
    as(WHO.bill);
    const r = await matchDeposit("dep", "dep1");
    expect(r).toMatchObject({ already: false, recorded: true, deposit: { id: "dep1", bank_account: "chk" } });
    expect(row("dep")).toMatchObject({ match_kind: "deposit", deposit: "dep1", matched_by: WHO.bill.userId });
    expect(state.db.payment_deposits!.find((d) => d.id === "dep1")).toMatchObject({ bank_account: "chk" });
    expect(cap.ledger).toHaveLength(1);
    expect(cap.ledger[0]).toMatchObject({ event_type: "deposit_matched", visibility: "board", payload: { deposit_id: "dep1", transaction_id: "dep", amount: 4310 } });
    expect(cap.ledger[0].summary).toBe("Deposit closed Dec 4, 2026 ($4,310.00) found on Operating checking ••1234 on Dec 6, 2026.");

    // A double click: the same answer, nothing written.
    expect(await matchDeposit("dep", "dep1")).toMatchObject({ already: true });
    expect(cap.ledger).toHaveLength(1);
    // GET no longer proposes it.
    expect((await matches()).deposits).toEqual([]);

    // Unmatch clears both sides; again, it is a no-op.
    expect(await unmatchDeposit("dep")).toMatchObject({ unmatched: true, transaction: { match_kind: "none", deposit: null } });
    expect(row("dep")).toMatchObject({ match_kind: "none", deposit: null, matched_by: null });
    expect(state.db.payment_deposits!.find((d) => d.id === "dep1")).toMatchObject({ bank_account: null });
    expect(await unmatchDeposit("dep")).toMatchObject({ unmatched: false });
  });

  it("refuses an open deposit, a different amount, another account, a deposit found elsewhere, an outflow and another community's deposit", async () => {
    expect(await reason(matchDeposit("dep", "dep-open"))).toBe("deposit_open");
    expect(await reason(matchDeposit("dep", "dep-theirs"))).toBe("deposit_not_found");
    expect(await reason(matchDeposit("in2", "dep1"))).toBe("amount_differs");
    expect(await reason(matchDeposit("out1", "dep1"))).toBe("amount_differs");
    state.db.payment_deposits!.find((d) => d.id === "dep1")!.bank_account = "sav";
    expect(await reason(matchDeposit("dep", "dep1"))).toBe("wrong_account");
    state.db.payment_deposits!.find((d) => d.id === "dep1")!.bank_account = null;
    state.db.bank_transactions!.push({ ...row("dep"), id: "dep-b", date: "2026-12-07" });
    await matchDeposit("dep", "dep1");
    expect(await reason(matchDeposit("dep-b", "dep1"))).toBe("deposit_taken");
    expect(await reason(matchDeposit("gone", "dep1"))).toBe("row_removed");
    expect(cap.ledger).toHaveLength(1);
  });

  it("deposits must be on; an owner gets 403", async () => {
    process.env.RECEIVABLES_FIELDS = "0";
    expect(await reason(matchDeposit("dep", "dep1"))).toBe("deposits_not_available");
    process.env.RECEIVABLES_FIELDS = "1";
    as(WHO.bob);
    expect(await status(matchDeposit("dep", "dep1"))).toBe(403);
    expect(await status(unmatchDeposit("dep"))).toBe(403);
  });
});
