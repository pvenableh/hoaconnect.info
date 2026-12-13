/**
 * Paid ahead before the start (package PB.A, docs/plan-past-books-worksheet.md
 * §2.4a): the Treasurer sends a list of homes; it is ONE board approval the
 * asker cannot decide; approved, every home gets 4.11's credit (a credit memo
 * held in Operating) in a few writes; rejected or withdrawn, nothing posts;
 * the notice hold is the list's; books rule 20 holds.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { booksRowsFrom, checkBooks } from "#core/shared/money/books-check";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const U = { pat: uuid(301), sam: uuid(302) };
const M = { pat: uuid(311), sam: uuid(312) };
const F = { op: uuid(701), res: uuid(702) };
const DOC = uuid(802);
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  pat: { userId: U.pat, memberId: M.pat, office: "president" } as Who,
  sam: { userId: U.sam, memberId: M.sam, office: "secretary" } as Who,
  bob: PERSONAS.owner,
};
const HOMES = 34;
const unit = (i: number) => uuid(2000 + i);
const owner = (i: number) => uuid(3000 + i);

function db(): Db {
  const base = seed();
  const fund = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, status: "active", opening_balance: "0.00", opening_balance_date: "2027-01-01", date_created: "2026-06-01", ...extra });
  const n = Array.from({ length: HOMES }, (_, i) => i + 1);
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, books_start_date: "2027-01-01", timezone: "America/New_York", is_demo: false } : o)),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.pat, organization: ORG, user: U.pat, first_name: "Pat", last_name: "Park", status: "active" },
      { id: M.sam, organization: ORG, user: U.sam, first_name: "Sam", last_name: "Lee", status: "active" },
      ...n.map((i) => ({ id: owner(i), organization: ORG, user: null, first_name: "Owner", last_name: `${i}`, status: "active" })),
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(321), hoa_member: M.pat, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(322), hoa_member: M.sam, title: "secretary", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    hoa_units: n.map((i) => ({ id: unit(i), organization: ORG, unit_number: String(100 + i) })),
    hoa_member_units: n.map((i) => ({ id: i, member_id: owner(i), unit_id: unit(i), member_type: "owner", status: "published" })),
    finance_funds: [fund(F.op, { name: "Operating", kind: "operating", opening_balance: "15000.00" }), fund(F.res, { name: "Reserve", kind: "reserve", opening_balance: "30000.00" })],
    books_openings: [{
      id: uuid(801), organization: ORG, state: "open", opened_at: "2026-12-10T12:00:00Z",
      statement_lines: [{ label: "Checking", mask: "1234", endingCents: 5_000_000, unclearedCents: 0, inTransitCents: 0 }],
      statement_total: "50000.00", under_review_opening: "5000.00",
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

const state: { who: Who; db: Db; fail?: { failCreate?: string } } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const ROUTES = {
  get: "#core/server/api/org/money/opening/index.get",
  send: "#core/server/api/org/money/opening/paid-ahead/index.post",
  hold: "#core/server/api/org/money/opening/paid-ahead/[approvalId]/hold.post",
  withdraw: "#core/server/api/org/money/opening/paid-ahead/[approvalId]/withdraw.post",
  withdrawOne: "#core/server/api/org/money/opening/adjustments/[id]/withdraw.post",
  decide: "#core/server/api/org/money/approvals/[id]/decide.post",
};

const as = (who: Who) => (state.who = who);
const status = async (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));
let k = 0;
// 32 homes paid the live $420.00, Unit 133 the old $400.00, Unit 134 $900.00 (two months and change).
const LIST = Array.from({ length: HOMES }, (_, i) => ({ home: String(101 + i), amount: i === 32 ? "400.00" : i === 33 ? "900" : "420.00", note: i === 0 ? "check 1182" : "" }));
const send = (body: Record<string, unknown> = {}) => h.send!(ev({ body: { orgId: ORG, clientKey: `key-pa-${++k}-xxxx`, lines: LIST, hold: true, ...body } }));
const decide = (approvalId: string, decision: "approve" | "reject") => h.decide!(ev({ params: { id: approvalId }, body: { orgId: ORG, decision } }));
async function approve(approvalId: string) {
  as(WHO.pat);
  await decide(approvalId, "approve");
  as(WHO.sam);
  return decide(approvalId, "approve");
}

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  const funds = await import("#core/server/utils/funds");
  for (const [key, v] of Object.entries(funds)) vi.stubGlobal(key, v);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("fundsOnFor", async () => true);
  const addons = await import("#core/server/utils/addons");
  vi.stubGlobal("orgGateSpecs", addons.orgGateSpecs);
  vi.stubGlobal("rememberOrgGate", () => null);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  for (const [key, path] of Object.entries(ROUTES)) h[key] = (await import(/* @vite-ignore */ path)).default;
});

beforeEach(() => {
  state.db = db();
  as(WHO.admin);
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
});

describe("sending a paid-ahead list", () => {
  it("is for admins and the Treasurer", async () => {
    as(WHO.bob);
    expect(await status(send())).toBe(403);
    as(WHO.pat);
    expect(await status(send())).toBe(403);
    expect(writes()).toHaveLength(0);
  });

  it("two submits at once make one batch and one approval, told once (4.12)", async () => {
    as(WHO.ann);
    const body = { orgId: ORG, clientKey: "key-pa-race-xxxx", lines: LIST, hold: true };
    const [a, b] = await Promise.all([h.send!(ev({ body })), h.send!(ev({ body }))]);
    expect(a.approval.id).toBe(b.approval.id);
    expect(state.db.money_approvals).toHaveLength(1);
    expect(state.db.money_approvals![0]!.client_key).toBe(`opening:${ORG}:key-pa-race-xxxx`);
    expect(state.db.opening_adjustments).toHaveLength(34);
    expect(new Set(state.db.opening_adjustments!.map((l) => l.approval))).toEqual(new Set([a.approval.id]));
    expect(cap.notices).toHaveLength(1);
  });

  it("a retry after a failure between the approval and its lines finds that approval (4.12)", async () => {
    as(WHO.ann);
    const body = { orgId: ORG, clientKey: "key-pa-orphan-xxxx", lines: LIST, hold: true };
    state.fail = { failUpdateBatch: "opening_adjustments" } as never;
    await h.send!(ev({ body })).catch(() => null);
    state.fail = undefined;
    expect(state.db.money_approvals).toHaveLength(1);
    expect(state.db.opening_adjustments!.every((l) => !l.approval)).toBe(true);
    const r = await h.send!(ev({ body }));
    expect(r).toMatchObject({ replayed: true, approval: { id: state.db.money_approvals![0]!.id } });
    expect(state.db.money_approvals).toHaveLength(1);
    expect(state.db.opening_adjustments!.every((l) => l.approval === r.approval.id)).toBe(true);
  });

  it("refuses a list with a problem before any write, naming each line", async () => {
    as(WHO.ann);
    const bad = [...LIST.slice(0, 2), { home: "999", amount: "420", note: "" }, { home: "101", amount: "10", note: "" }];
    const e = await send({ lines: bad }).catch((x) => x);
    expect(e.statusCode).toBe(422);
    expect(e.data.lines.filter((l: any) => l.problem).map((l: any) => l.row)).toEqual([3, 4]);
    expect(writes()).toHaveLength(0);
  });

  it("credits 34 homes in one approval the asker can't decide; the board's approval posts each once", async () => {
    as(WHO.ann);
    const r = await send();
    expect(r).toMatchObject({ count: 34, totalCents: 32 * 42000 + 40000 + 90000 });
    const lines = state.db.opening_adjustments!;
    expect(lines).toHaveLength(34);
    expect(new Set(lines.map((l) => l.approval))).toEqual(new Set([r.approval.id]));
    expect(lines.every((l) => l.kind === "owner" && l.status === "proposed" && Number(l.amount) < 0 && l.document === DOC)).toBe(true);
    expect(lines[0]).toMatchObject({ member: owner(1), unit: unit(1), reason: "Paid before Jan 1, 2027 for dues from Jan 1, 2027: check 1182" });
    const approvals = state.db.money_approvals!;
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ kind: "opening", amount: -(32 * 420 + 400 + 900), lines: { paidAhead: true, hold: true } });
    expect(cap.notices.map((n) => n.subject)).toEqual(["An opening adjustment needs your approval"]);
    expect(cap.notices[0]!.message).toMatch(/^Post paid-ahead credits for 34 homes, \$14,740\.00 \(paid before Jan 1, 2027\)/);

    // The asker can't decide it.
    expect(await status(decide(r.approval.id, "approve"))).toBe(403);
    // A replay answers the first and writes nothing.
    fake.reset();
    expect(await h.send!(ev({ body: { orgId: ORG, clientKey: `key-pa-${k}-xxxx`, lines: LIST, hold: true } }))).toMatchObject({ replayed: true, count: 34 });
    expect(writes()).toHaveLength(0);

    fake.reset();
    await approve(r.approval.id);
    expect(state.db.opening_adjustments!.every((l) => l.status === "posted")).toBe(true);
    const memos = state.db.payment_transactions!.filter((t) => String(t.stripe_payment_intent_id).startsWith("opening_"));
    expect(memos).toHaveLength(34);
    expect(memos.every((t) => t.method === "credit_memo" && t.status === "succeeded")).toBe(true);
    const credit = state.db.payment_allocations!;
    expect(credit).toHaveLength(34);
    expect(credit.every((a) => a.kind === "credit" && a.fund === F.op && !a.payment_request)).toBe(true);
    // Few writes for the batch: transactions, allocations, lines, one audit line (not one round per home).
    const batchWrites = writes().filter((c) => ["payment_transactions", "payment_allocations", "opening_adjustments"].includes(c.collection));
    expect(batchWrites.length).toBeLessThanOrEqual(3);
    expect(cap.ledger.filter((l) => l.event_type === "opening_adjusted")).toHaveLength(1);
    // The fund openings and the line under review do not move: the cash was in the opening already.
    expect(state.db.finance_funds!.map((f) => f.opening_balance)).toEqual(["15000.00", "30000.00"]);

    // Books rule 20 holds.
    const read = {
      org: state.db.hoa_organizations!.filter((o) => o.id === ORG),
      funds: state.db.finance_funds,
      transactions: state.db.payment_transactions,
      allocations: state.db.payment_allocations,
      charges: state.db.payment_requests,
      opening: state.db.books_openings,
      openingAdjustments: state.db.opening_adjustments,
      openingApprovals: state.db.money_approvals,
    } as Record<string, any[]>;
    const rule = checkBooks(booksRowsFrom(read), { mode: "test" }).rules.find((x) => x.rule === 20)!;
    expect(rule.failures).toEqual([]);

    // The record reads the list as one, not as 34 adjustments.
    as(WHO.ann);
    const g = await h.get!(ev({ query: { orgId: ORG } }));
    expect(g.adjustments).toEqual([]);
    expect(g.paidAhead.lists).toHaveLength(1);
    expect(g.paidAhead.lists[0]).toMatchObject({ status: "posted", count: 34 });
    expect(g.paidAhead.summary).toBe("Paid ahead for 2027: $14,740.00, 34 homes");
  });

  it("refuses a second list for a home that is still waiting", async () => {
    as(WHO.ann);
    await send({ lines: LIST.slice(0, 2) });
    const e = await send({ lines: LIST.slice(1, 3) }).catch((x) => x);
    expect([e.statusCode, e.data.lines.map((l: any) => !!l.problem)]).toEqual([422, [true, false]]);
  });
});

describe("rejected, withdrawn, held", () => {
  it("rejected: every line rejected, nothing posted", async () => {
    as(WHO.ann);
    const r = await send({ lines: LIST.slice(0, 3) });
    as(WHO.pat);
    await decide(r.approval.id, "reject");
    as(WHO.sam);
    await decide(r.approval.id, "reject").catch(() => null);
    expect(state.db.opening_adjustments!.map((l) => l.status)).toEqual(["rejected", "rejected", "rejected"]);
    expect(state.db.payment_transactions!).toHaveLength(0);
  });

  it("withdrawn by the asker: the whole list; one line can't be withdrawn alone", async () => {
    as(WHO.ann);
    const r = await send({ lines: LIST.slice(0, 3) });
    const first = state.db.opening_adjustments![0]!;
    expect(await h.withdrawOne!(ev({ params: { id: first.id }, body: { orgId: ORG } })).catch((e) => [e.statusCode, e.data?.reason])).toEqual([409, "batch_line"]);
    await h.withdraw!(ev({ params: { approvalId: r.approval.id }, body: { orgId: ORG } }));
    expect(state.db.opening_adjustments!.map((l) => l.status)).toEqual(["withdrawn", "withdrawn", "withdrawn"]);
    expect(state.db.money_approvals![0]!.state).toBe("superseded");
  });

  it("the hold is the list's, and only while it waits", async () => {
    as(WHO.ann);
    const r = await send({ lines: LIST.slice(0, 2), hold: false });
    await h.hold!(ev({ params: { approvalId: r.approval.id }, body: { orgId: ORG, hold: true } }));
    expect(state.db.money_approvals![0]!.lines).toMatchObject({ paidAhead: true, hold: true });
    as(WHO.bob);
    expect(await status(h.hold!(ev({ params: { approvalId: r.approval.id }, body: { orgId: ORG, hold: false } })))).toBe(403);
    await approve(r.approval.id);
    as(WHO.ann);
    expect(await status(h.hold!(ev({ params: { approvalId: r.approval.id }, body: { orgId: ORG, hold: false } })))).toBe(409);
  });
});
