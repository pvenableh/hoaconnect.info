/**
 * POST /api/org/bank/transactions/:id/record-expense and its candidates
 * (docs/plan-finance-dashboard.md §4a.3, F7): a money-out feed row becomes a
 * categorised paid expense linked to it, with no approval; a matching expense
 * is offered instead of a second; a double press makes one.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";
import { expenseIdsFor, pickExpenseId } from "#core/server/utils/bank-row-expense";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const V = { fpl: uuid(801), theirs: uuid(802) };
const SAME = uuid(811);
const APPROVED = uuid(812);
const SUBMITTED = uuid(813);

function db(): Db {
  const base = seed();
  const tx = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, account: "chk", date: "2027-02-03", amount: "-300.00", name: "FPL DIRECT DEBIT", merchant: null, pending: false, removed_at: null,
    match_kind: "none", deposit: null, payout: null, expense: null, vendor: null, source: "plaid", ...extra,
  });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, books_start_date: "2027-01-01", modules: { board: true, finance_level: "track" } } : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating" }],
    bank_accounts: [
      { id: "chk", organization: ORG, name: "Operating checking", mask: "1234", status: "active", fund: null },
      { id: "res", organization: ORG, name: "Reserve savings", mask: "9999", status: "active", fund: "f-res" },
    ],
    hoa_vendors: [
      { id: V.fpl, organization: ORG, company: "Florida Power & Light", category: "other", status: "active", default_category: "utilities" },
      { id: V.theirs, organization: OTHER, company: "Theirs", category: "other", status: "active" },
    ],
    bank_transactions: [
      tx("out", {}),
      tx("fplrow", { vendor: V.fpl, amount: "-412.75", date: "2027-02-05" }),
      tx("reserve", { account: "res", amount: "-50.00" }),
      tx("old", { date: "2026-12-30" }),
      tx("upload", { source: "upload" }),
      tx("pending", { pending: true }),
      tx("deposit", { amount: "300.00" }),
      tx("removed", { removed_at: "2027-02-04T00:00:00Z" }),
      tx("appr", { amount: "-1200.00", date: "2027-02-10" }),
      tx("subm", { amount: "-640.00", date: "2027-02-12" }),
      tx("late", { amount: "-1200.00", date: "2027-04-30" }),
      tx("same", { amount: "-777.00", date: "2027-02-06" }),
      tx("linked", { match_kind: "ignored" }),
    ],
    payment_expenses: [
      { id: APPROVED, organization: ORG, title: "Elevator contract", vendor: "Otis", amount: 1200, status: "approved", expense_date: "2027-01-20", approval: null, project: null, receipt: null, entered_by: uuid(5) },
      { id: SUBMITTED, organization: ORG, title: "Gate repair", vendor: "Gates Inc", amount: 640, status: "submitted", expense_date: "2027-02-01", approval: null, project: null, receipt: null, entered_by: uuid(5) },
      { id: SAME, organization: ORG, title: "Pool service", vendor: "Splash", amount: 777, status: "paid", paid_date: "2027-02-04", expense_date: "2027-02-04" },
    ],
    money_approvals: [],
  };
}

const state: { who: Who; db: Db; fail?: any } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let record: (e: any) => Promise<any>;
let candidates: (e: any) => Promise<any>;
let link: (e: any) => Promise<any>;
let pay: (e: any) => Promise<any>;

const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;
const expenses = () => state.db.payment_expenses!;
const BASE = 3;
const mine = () => expenses().filter((x) => x.paid_at_bank);
const counted = () => expenses().filter((x) => ["submitted", "approved", "paid"].includes(String(x.status)));
const call = (id: string, over: Record<string, unknown> = {}) => record(ev({ params: { id }, body: { orgId: ORG, category: "utilities", ...over } }));
const reason = (p: Promise<any>) => p.then(() => null, (e) => e.data?.reason ?? e.statusCode ?? "error");

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, key: string) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && (key === "expenses" || featureOn(org.modules, key))) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  record = (await import("#core/server/api/org/bank/transactions/[id]/record-expense.post")).default;
  candidates = (await import("#core/server/api/org/bank/transactions/[id]/expense-candidates.get")).default;
  link = (await import("#core/server/api/org/bank/transactions/[id].patch")).default;
  pay = (await import("#core/server/api/org/expenses/[id]/pay.post")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
  cap.ledger.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("Record as Expense from a bank row", () => {
  it("books a categorised paid expense from the row, linked, paid at the bank, no approval", async () => {
    const res = await call("out");
    const [e] = mine();
    expect(e).toMatchObject({ id: res.expense.id, organization: ORG, category: "utilities", amount: 300, status: "paid", paid_at_bank: true, paid_date: "2027-02-03", expense_date: "2027-02-03", fund: null, vendor: null, vendor_ref: null });
    // The bank's wording can name a person (a Zelle payment): the title is the category, the wording stays in the reference.
    expect(e!.title).toBe("Utilities");
    expect(e!.title).not.toMatch(/FPL/);
    expect(e!.paid_reference).toBe("Bank: FPL DIRECT DEBIT");
    expect(row("out")).toMatchObject({ match_kind: "expense", expense: e!.id, matched_by: PERSONAS.admin.userId });
    expect(state.db.money_approvals).toHaveLength(0);
    expect(cap.ledger.map((l) => l.event_type)).toEqual(["expense_recorded"]);
    expect(cap.ledger[0].payload).toMatchObject({ paid_at_bank: true, bank_transaction: "out", category: "Utilities", amount: 300, paid_without_approval: false });
  });

  it("uses the vendor confirmed on the row and its usual category is offered by the candidates route", async () => {
    const c = await candidates(ev({ params: { id: "fplrow" }, query: { orgId: ORG } }));
    expect(c).toMatchObject({ recorded: false, candidates: [], vendor: { id: V.fpl, label: "Florida Power & Light", default_category: "utilities" } });
    await call("fplrow");
    expect(expenses().find((x) => x.amount === 412.75)).toMatchObject({ vendor_ref: V.fpl, vendor: "Florida Power & Light", title: "Florida Power & Light", category: "utilities" });
  });

  it("takes the account's fund, so reserve money is the reserve's", async () => {
    await call("reserve", { category: "reserve_projects" });
    expect(expenses().find((x) => x.amount === 50)).toMatchObject({ fund: "f-res" });
  });

  it("will not save a vendor outside the directory", async () => {
    expect(await reason(call("out", { vendor: V.theirs }))).toBe("vendor_not_in_directory");
    expect(await reason(call("out", { vendor: uuid(999) }))).toBe("vendor_not_in_directory");
    expect(expenses()).toHaveLength(BASE);
    expect(row("out").match_kind).toBe("none");
  });

  it("two people recording the row at once, or a double press, make one expense", async () => {
    const results = await Promise.allSettled([call("out"), call("out")]);
    expect(expenses().filter((x) => x.paid_at_bank)).toHaveLength(1);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(cap.ledger).toHaveLength(1);
    const again = await call("out");
    expect(again).toMatchObject({ replayed: true });
    expect(expenses().filter((x) => x.paid_at_bank)).toHaveLength(1);
    expect(cap.ledger).toHaveLength(1);
  });

  it("finishes the link a first request left undone, without a second expense or Ledger line", async () => {
    await call("out");
    Object.assign(row("out"), { match_kind: "none", expense: null });
    const again = await call("out");
    expect(again.expense.id).toBe(expenses().find((x) => x.paid_at_bank)!.id);
    expect(row("out")).toMatchObject({ match_kind: "expense" });
    expect(expenses().filter((x) => x.paid_at_bank)).toHaveLength(1);
    expect(cap.ledger).toHaveLength(1);
  });

  it("offers a matching paid expense instead of a second, and counts once either way", async () => {
    const c = await candidates(ev({ params: { id: "same" }, query: { orgId: ORG } }));
    expect(c.candidates).toEqual([expect.objectContaining({ id: SAME, title: "Pool service", amount: 777 })]);
    expect(await reason(call("same"))).toBe("matching_expense");
    expect(expenses()).toHaveLength(BASE);

    // Link it instead: one expense, the row matched to it.
    await link(ev({ params: { id: "same" }, body: { orgId: ORG, expense: SAME } }));
    expect(row("same")).toMatchObject({ match_kind: "expense", expense: SAME });
    expect(expenses()).toHaveLength(BASE);

    // Or say it is a different one.
    state.db = db();
    const made = await call("same", { confirmNew: true });
    expect(expenses().filter((x) => x.paid_at_bank)).toHaveLength(1);
    expect(made.created).toBe(true);
    expect(expenses()).toHaveLength(BASE + 1);
  });

  it("an expense another row has already taken is not offered", async () => {
    row("linked").match_kind = "expense";
    row("linked").expense = SAME;
    row("same").amount = "-777.00";
    const c = await candidates(ev({ params: { id: "same" }, query: { orgId: ORG } }));
    expect(c.candidates).toEqual([]);
  });

  it("is for the feed only: not before the books start, an uploaded statement row (not the feed), a pending, removed, or money-in row, or one already handled", async () => {
    for (const [id, why] of [["old", "before_start"], ["upload", "not_found"], ["pending", "row_pending"], ["removed", "row_removed"], ["deposit", "not_an_outflow"], ["linked", "already_matched"]] as const) {
      expect(await reason(call(id)), id).toBe(why);
    }
    expect(expenses()).toHaveLength(BASE);
  });

  it("asks for a category, and is for those who may match rows", async () => {
    expect(await reason(call("out", { category: "bribes" }))).toBe("bad_body");
    expect(await reason(call("out", { category: undefined }))).toBe("bad_body");
    state.who = PERSONAS.owner;
    expect(await reason(call("out"))).toBe(403);
    expect(expenses()).toHaveLength(BASE);
  });

  it("after Unlink the expense stays, is offered back, and is not made again", async () => {
    const first = await call("out");
    await link(ev({ params: { id: "out" }, body: { orgId: ORG, expense: null } }));
    expect(row("out").match_kind).toBe("none");
    const c = await candidates(ev({ params: { id: "out" }, query: { orgId: ORG } }));
    // Offered to link, so the sheet never asks for a category it would not use.
    expect(c.candidates.map((x: any) => x.id)).toEqual([first.expense.id]);
    const again = await call("out");
    expect(again.expense.id).toBe(first.expense.id);
    expect(expenses().filter((x) => x.paid_at_bank)).toHaveLength(1);
  });

  it("an expense since linked to another row is that row's: this row makes its own", () => {
    const ids = expenseIdsFor(ORG, "out");
    const own = [{ id: ids[0]!, status: "paid" }];
    expect(pickExpenseId(ids, own)).toEqual({ id: ids[0], existing: true });
    expect(pickExpenseId(ids, own, new Set([ids[0]!]))).toEqual({ id: ids[1], existing: false });
  });

  it("after a void the row is released and a new expense can be made, the voided one not counted again", async () => {
    const first = await call("out");
    const { releaseBankRow } = await import("#core/server/utils/money-approvals");
    expenses().find((x) => x.id === first.expense.id)!.status = "void";
    await releaseBankRow(ORG, first.expense.id);
    expect(row("out")).toMatchObject({ match_kind: "none", expense: null });
    const second = await call("out");
    expect(second.expense.id).not.toBe(first.expense.id);
    expect(second.expense.id).toBe(expenseIdsFor(ORG, "out")[1]);
    const counted = expenses().filter((x) => x.paid_at_bank && x.status !== "void");
    expect(counted).toHaveLength(1);
    expect(row("out")).toMatchObject({ match_kind: "expense", expense: second.expense.id });
  });
});

describe("an expense not yet paid is the same spending (the debit finds it)", () => {
  it("offers an approved match with its status, from its expense date, and will not make a second", async () => {
    const c = await candidates(ev({ params: { id: "appr" }, query: { orgId: ORG } }));
    expect(c.candidates).toEqual([expect.objectContaining({ id: APPROVED, status: "approved", title: "Elevator contract", date: "2027-01-20" })]);
    expect(await reason(call("appr"))).toBe("matching_expense");
    expect(mine()).toHaveLength(0);
  });

  it("the window: 5 days before to 45 after the expense date, not a debit months later", async () => {
    const late = await candidates(ev({ params: { id: "late" }, query: { orgId: ORG } }));
    expect(late.candidates).toEqual([]);
  });

  it("marking the approved one paid on the row's day, then linking, leaves one counted expense", async () => {
    await pay(ev({ params: { id: APPROVED }, body: { orgId: ORG, paidDate: "2027-02-10", reference: "Bank: FPL DIRECT DEBIT" } }));
    expect(expenses().find((x) => x.id === APPROVED)).toMatchObject({ status: "paid", paid_date: "2027-02-10", paid_without_approval: false });
    await link(ev({ params: { id: "appr" }, body: { orgId: ORG, expense: APPROVED } }));
    expect(row("appr")).toMatchObject({ match_kind: "expense", expense: APPROVED });
    expect(counted().filter((x) => x.amount === 1200)).toHaveLength(1);
    expect(mine()).toHaveLength(0);
  });

  it("names a submitted match and leaves its round alone; it cannot be linked until paid", async () => {
    const c = await candidates(ev({ params: { id: "subm" }, query: { orgId: ORG } }));
    expect(c.candidates).toEqual([expect.objectContaining({ id: SUBMITTED, status: "submitted" })]);
    expect(await reason(link(ev({ params: { id: "subm" }, body: { orgId: ORG, expense: SUBMITTED } })))).toBe("bad_expense");
    expect(expenses().find((x) => x.id === SUBMITTED)).toMatchObject({ status: "submitted", approval: null });
    expect(state.db.money_approvals).toHaveLength(0);
    // Recording a separate expense stays possible by saying so.
    const made = await call("subm", { confirmNew: true });
    expect(made.created).toBe(true);
  });
});

describe("the learner on the feed (docs/spec-bank-learner.md §6.2)", () => {
  const memory = () => state.db.payee_memory ?? [];

  it("recording an expense teaches the payee; a replay counts once", async () => {
    await call("out");
    await call("out");
    expect(memory()).toEqual([expect.objectContaining({ direction: "out", total: 1, answers: [expect.objectContaining({ kind: "expense", category: "utilities", count: 1 })] })]);
    expect(row("out").learned).toBe("expense|utilities||");
    expect(row("out").payee_key).toBeTruthy();
  });

  it("a failing learner leaves the recorded expense in place", async () => {
    (state as any).fail = { failUpdateBatch: "bank_transactions" };
    const res = await call("out");
    (state as any).fail = undefined;
    expect(res.created).toBe(true);
    expect(row("out").match_kind).toBe("expense");
    expect(memory()).toEqual([]);
  });

  it("Not ours teaches not_ours and putting the row back takes it out", async () => {
    await link(ev({ params: { id: "out" }, body: { orgId: ORG, match_kind: "ignored" } }));
    expect(memory()[0]).toMatchObject({ total: 1, answers: [expect.objectContaining({ kind: "not_ours" })] });
    await link(ev({ params: { id: "out" }, body: { orgId: ORG, match_kind: "none" } }));
    expect(memory()[0]).toMatchObject({ total: 0, answers: [] });
    expect(row("out").learned).toBeNull();
  });

  it("a note teaches nothing", async () => {
    await link(ev({ params: { id: "out" }, body: { orgId: ORG, note: "checked" } }));
    expect(memory()).toEqual([]);
  });

  it("the feed's waiting rows carry the payee and memory's suggestion with its strength", async () => {
    const list = (await import("#core/server/api/org/bank/transactions/index.get")).default;
    const at = "2027-01-01T00:00:00Z";
    state.db.payee_memory = [{
      id: "m1", organization: ORG, direction: "out", payee_key: row("out").payee_key ?? "", key: "k", total: 3, last_tagged_at: at, last_corrected_at: null, assistant: null,
      answers: [{ kind: "expense", category: "utilities", vendor: null, fund: null, count: 3, first_at: at, last_at: at }],
    }];
    const first = await list(ev({ query: { orgId: ORG } }));
    const key = first.transactions.find((t: any) => t.id === "out").payeeKey;
    expect(key).toBeTruthy();
    state.db.payee_memory![0]!.payee_key = key;
    const res = await list(ev({ query: { orgId: ORG } }));
    const out = res.transactions.find((t: any) => t.id === "out");
    expect(out.suggestion).toMatchObject({ kind: "expense", category: "utilities", strength: "strong" });
    expect(res.transactions.find((t: any) => t.id === "pending").suggestion).toBeUndefined();
    expect(res.transactions.find((t: any) => t.id === "linked").payeeKey).toBeUndefined();
  });
});
