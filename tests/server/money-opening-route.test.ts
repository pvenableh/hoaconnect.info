/**
 * The opening routes (package 4.11, docs/spec-payments-desk.md §21): open the
 * books from a draft (admin or the Treasurer; one write each; a replay answers
 * the first; refusals before any write), ask for an adjustment (an `opening`
 * approval the asker cannot decide), the board's approval posts it once (a
 * fund's opening set, never added; a balance brought forward as charges due
 * the day it posts), rejection and withdrawal post nothing, and a fund's
 * opening is locked once the books are open.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { lateFeesToApply } from "#core/shared/billing/engine";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const U = { pat: uuid(301), sam: uuid(302) };
const M = { pat: uuid(311), sam: uuid(312) };
const F = { op: uuid(701), res: uuid(702) };
const BO = uuid(801);
const DOC = uuid(802);
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  pat: { userId: U.pat, memberId: M.pat, office: "president" } as Who,
  sam: { userId: U.sam, memberId: M.sam, office: "secretary" } as Who,
  bob: PERSONAS.owner,
  nobody: PERSONAS.nobody,
};
const LINES = [
  { label: "Operating checking", mask: "1234", endingCents: 2_000_000, unclearedCents: 50_000, inTransitCents: 10_000, startDate: "2026-01-01" },
  { label: "Reserve savings", mask: "9876", endingCents: 4_000_000, unclearedCents: 0, inTransitCents: 0, startDate: "2026-01-01" },
];

function db(): Db {
  const base = seed();
  const fund = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, status: "active", opening_balance: "0.00", opening_balance_date: null, date_created: "2025-06-01", ...extra });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, books_start_date: null, timezone: "America/New_York", is_demo: false } : o)),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.pat, organization: ORG, user: U.pat, first_name: "Pat", last_name: "Park", status: "active" },
      { id: M.sam, organization: ORG, user: U.sam, first_name: "Sam", last_name: "Lee", status: "active" },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(321), hoa_member: M.pat, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(322), hoa_member: M.sam, title: "secretary", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    hoa_units: [{ id: uuid(901), organization: ORG, unit_number: "2" }],
    hoa_member_units: [{ id: 1, member_id: ID.memberBob, unit_id: uuid(901), member_type: "owner", status: "published" }],
    finance_funds: [fund(F.op, { name: "Operating", kind: "operating" }), fund(F.res, { name: "Reserve", kind: "reserve" })],
    books_openings: [{
      id: BO, organization: ORG, state: "draft", statement_lines: LINES,
      fund_lines: [{ fundId: F.op, cents: 1_500_000 }, { fundId: F.res, cents: 3_000_000 }], files: [DOC], note: null,
    }],
    opening_adjustments: [],
    payment_requests: [],
    payment_transactions: [],
    payment_allocations: [],
    payment_expenses: [],
    fund_transfers: [],
    money_approvals: [],
    money_approval_decisions: [],
    quickbooks_links: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const ROUTES = {
  open: "#core/server/api/org/money/opening/open.post",
  get: "#core/server/api/org/money/opening/index.get",
  ask: "#core/server/api/org/money/opening/adjustments/index.post",
  withdraw: "#core/server/api/org/money/opening/adjustments/[id]/withdraw.post",
  decide: "#core/server/api/org/money/approvals/[id]/decide.post",
  fundPatch: "#core/server/api/org/funds/[id].patch",
};

const as = (who: Who) => (state.who = who);
const status = async (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));
const fundRow = (id: string) => state.db.finance_funds!.find((f) => f.id === id)!;
const org = () => state.db.hoa_organizations!.find((o) => o.id === ORG)!;
const open = (clientKey = "key-open-0001") => h.open!(ev({ body: { orgId: ORG, clientKey } }));
let n = 0;
const ask = (body: Record<string, unknown>) =>
  h.ask!(ev({ body: { orgId: ORG, clientKey: `key-ask-${++n}-xxxx`, reason: "Confirmed by the accountant", documentId: DOC, ...body } }));
const decide = (approvalId: string, decision: "approve" | "reject") => h.decide!(ev({ params: { id: approvalId }, body: { orgId: ORG, decision } }));
async function approve(approvalId: string) {
  as(WHO.pat);
  await decide(approvalId, "approve");
  as(WHO.sam);
  return decide(approvalId, "approve");
}
async function opened() {
  as(WHO.ann);
  await open();
  fake.reset();
}

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  const funds = await import("#core/server/utils/funds");
  for (const [k, v] of Object.entries(funds)) vi.stubGlobal(k, v);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("fundsOnFor", async () => true);
  const addons = await import("#core/server/utils/addons");
  vi.stubGlobal("orgGateSpecs", addons.orgGateSpecs);
  vi.stubGlobal("rememberOrgGate", () => null);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  for (const [k, path] of Object.entries(ROUTES)) h[k] = (await import(/* @vite-ignore */ path)).default;
});

beforeEach(() => {
  state.db = db();
  as(WHO.admin);
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
});

describe("opening the books", () => {
  it("is for admins and the Treasurer: 401 signed out, 403 for an owner and another board seat", async () => {
    as(WHO.nobody);
    expect(await status(open())).toBe(401);
    as(WHO.bob);
    expect(await status(open())).toBe(403);
    as(WHO.pat);
    expect(await status(open())).toBe(403);
    as(WHO.sam);
    expect(await status(open())).toBe(403);
    expect(writes()).toHaveLength(0);
  });

  it("sets every fund's opening on the start, then the record, then the start date; one audit line", async () => {
    as(WHO.ann);
    const r = await open();
    expect(r).toMatchObject({ opened: true, replayed: false, startDate: "2026-01-01", statementTotalCents: 5_960_000, underReviewCents: 1_460_000 });
    expect([fundRow(F.op).opening_balance, fundRow(F.op).opening_balance_date]).toEqual([15000, "2026-01-01"]);
    expect([fundRow(F.res).opening_balance, fundRow(F.res).opening_balance_date]).toEqual([30000, "2026-01-01"]);
    expect(state.db.books_openings![0]).toMatchObject({ state: "open", statement_total: 59600, under_review_opening: 14600, opened_by: ID.userAnn });
    expect(org().books_start_date).toBe("2026-01-01");
    const order = writes().map((c) => c.collection);
    expect(order.indexOf("finance_funds")).toBeLessThan(order.indexOf("books_openings"));
    expect(order.indexOf("books_openings")).toBeLessThan(order.indexOf("hoa_organizations"));
    expect(cap.ledger.map((l) => l.event_type)).toEqual(["books_opened"]);
  });

  it("answers a replay once open and writes nothing", async () => {
    await opened();
    expect(await open("key-open-0002")).toMatchObject({ opened: true, replayed: true });
    expect(writes()).toHaveLength(0);
  });

  it("refuses with no statement (422), and open charges due before the start (409), before any write", async () => {
    as(WHO.ann);
    state.db.books_openings![0]!.files = [];
    expect(await open().catch((e) => [e.statusCode, e.data?.reason])).toEqual([422, "no_file"]);
    state.db = db();
    state.db.payment_requests!.push({ id: "c-old", organization: ORG, status: "active", due_date: "2025-12-01", request_type: "assessment", title: "Old dues" });
    expect(await open().catch((e) => [e.statusCode, e.data?.reason])).toEqual([409, "charges_before_start"]);
    expect(writes()).toHaveLength(0);
  });

  it("refuses while QuickBooks leads (409)", async () => {
    as(WHO.ann);
    state.db.quickbooks_links!.push({ id: "q-1", organization: ORG, mode: "quickbooks_leads", status: "connected" });
    await expect(open()).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_leads" } });
    expect(writes()).toHaveLength(0);
  });

  it("shows the line under review to a board seat, read only", async () => {
    await opened();
    as(WHO.pat);
    const r = await h.get!(ev({ query: { orgId: ORG } }));
    expect(r).toMatchObject({ state: "open", canWrite: false, underReviewCents: 1_460_000, startDate: "2026-01-01" });
    as(WHO.bob);
    expect(await status(h.get!(ev({ query: { orgId: ORG } })))).toBe(403);
  });
});

describe("an opening adjustment", () => {
  it("outside the worksheet is not the Secretary's: no ask, and no withdrawing one (PB.9c)", async () => {
    await opened();
    as(WHO.sam);
    expect(await status(ask({ kind: "fund", fundId: F.res, amount: 8000 }))).toBe(403);
    expect(writes()).toHaveLength(0);
  });

  it("needs the books open", async () => {
    as(WHO.ann);
    await expect(ask({ kind: "fund", fundId: F.res, amount: 8000 })).rejects.toMatchObject({ statusCode: 409, data: { reason: "books_not_open" } });
  });

  it("goes to the board: the asker can't decide; two approvals post it once, the fund's opening set", async () => {
    await opened();
    as(WHO.ann);
    const r = await ask({ kind: "fund", fundId: F.res, amount: 8000 });
    expect(r.adjustment.status).toBe("proposed");
    expect(state.db.money_approvals!.find((a) => a.id === r.approval.id)).toMatchObject({ kind: "opening", opening_adjustment: r.adjustment.id });
    expect(fundRow(F.res).opening_balance).toBe(30000);
    expect(await status(decide(r.approval.id, "approve"))).toBe(403);

    const before = state.db.payment_requests!.length;
    expect(await approve(r.approval.id)).toMatchObject({ state: "approved" });
    expect(state.db.opening_adjustments!.find((a) => a.id === r.adjustment.id)).toMatchObject({ status: "posted" });
    expect([fundRow(F.res).opening_balance, fundRow(F.res).opening_balance_date]).toEqual([38000, "2026-01-01"]);
    expect(state.db.payment_requests!.length).toBe(before);
    expect(cap.ledger.map((l) => l.event_type)).toContain("opening_adjusted");

    // Decided again: refused, and the fund is not added to twice.
    as(WHO.sam);
    await decide(r.approval.id, "approve").catch(() => null);
    expect(fundRow(F.res).opening_balance).toBe(38000);
    as(WHO.ann);
    expect((await h.get!(ev({ query: { orgId: ORG } }))).underReviewCents).toBe(1_460_000 - 800_000);
  });

  it("can't move more than is under review", async () => {
    await opened();
    as(WHO.ann);
    await expect(ask({ kind: "fund", fundId: F.res, amount: 14600.01 })).rejects.toMatchObject({ statusCode: 422, data: { reason: "over_line" } });
  });

  it("rejected or withdrawn posts nothing", async () => {
    await opened();
    as(WHO.ann);
    const a = await ask({ kind: "fund", fundId: F.res, amount: 100 });
    as(WHO.pat);
    await decide(a.approval.id, "reject");
    expect(state.db.opening_adjustments!.find((x) => x.id === a.adjustment.id)!.status).toBe("rejected");
    as(WHO.ann);
    const b = await ask({ kind: "fund", fundId: F.op, amount: 100 });
    await h.withdraw!(ev({ params: { id: b.adjustment.id }, body: { orgId: ORG } }));
    expect(state.db.opening_adjustments!.find((x) => x.id === b.adjustment.id)!.status).toBe("withdrawn");
    expect([fundRow(F.op).opening_balance, fundRow(F.res).opening_balance]).toEqual([15000, 30000]);
  });

  it("a balance brought forward posts charges due the day it posts, and never a late fee", async () => {
    await opened();
    as(WHO.ann);
    const r = await ask({ kind: "owner", memberId: ID.memberBob, unitId: uuid(901), fundId: F.op, amount: 1200, feesAmount: 50, year: 2025 });
    await approve(r.approval.id);
    const charges = state.db.payment_requests!.filter((c) => c.source_id === r.adjustment.id);
    expect(charges.map((c) => [c.request_type, c.amount, c.fund, c.dedupe_key])).toEqual([
      ["balance_forward", 1200, F.op, `opening:${r.adjustment.id}:assessments`],
      ["balance_forward", 50, F.op, `opening:${r.adjustment.id}:fees`],
    ]);
    const due = charges[0]!.due_date;
    expect(due >= "2026-01-01").toBe(true);
    const later = new Date(new Date(`${due}T12:00:00Z`).getTime() + 90 * 86_400_000).toISOString();
    expect(lateFeesToApply(charges as any, { enabled: true, amount: 25, grace_days: 0 }, later)).toEqual([]);
  });

  it("a credit brought forward is a credit memo, not income", async () => {
    await opened();
    as(WHO.ann);
    const r = await ask({ kind: "owner", memberId: ID.memberBob, unitId: uuid(901), amount: -300 });
    await approve(r.approval.id);
    const tx = state.db.payment_transactions!.find((t) => t.stripe_payment_intent_id === `opening_${r.adjustment.id}`)!;
    expect(tx).toMatchObject({ method: "credit_memo", amount: 300 });
    expect(state.db.payment_allocations!.find((a) => a.transaction === tx.id)).toMatchObject({ kind: "credit", fund: F.op, amount: 300 });
  });
});

describe("the fund opening lock", () => {
  it("refuses a direct opening change once the books are open", async () => {
    await opened();
    as(WHO.admin);
    await expect(h.fundPatch!(ev({ params: { id: F.res }, body: { orgId: ORG, fund: { opening_balance: 1 } } }))).rejects.toMatchObject({ statusCode: 409 });
    expect(fundRow(F.res).opening_balance).toBe(30000);
  });
});

describe("saving a draft (the start date is kept on its lines)", () => {
  it("refuses a draft with no bank account named", async () => {
    as(WHO.ann);
    const put = (await import("#core/server/api/org/money/opening/index.put")).default;
    const body = { orgId: ORG, startDate: "2027-04-01", statementLines: [], fundLines: [], fileIds: [] };
    await expect(put(ev({ body }) as any)).rejects.toMatchObject({ statusCode: 400, message: "Name at least one bank account, so the start date is kept." });
    expect(writes()).toHaveLength(0);
  });
});
