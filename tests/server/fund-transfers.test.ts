/**
 * Fund transfers with approvals (docs/spec-funds.md §4, Q8): propose → decide →
 * done, the gates, closed/foreign/same funds refused, void while undecided,
 * and the Ledger entries. The approval rule is the shipped one (spend's):
 * whoever proposes cannot decide.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const U = { pat: uuid(301), sam: uuid(302), dee: uuid(303) };
const M = { pat: uuid(311), sam: uuid(312), dee: uuid(313) };
const F = { op: uuid(701), res: uuid(702), pool: uuid(703), old: uuid(704), theirs: uuid(705), quiet: uuid(706) };
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  pat: { userId: U.pat, memberId: M.pat, office: "president" } as Who,
  sam: { userId: U.sam, memberId: M.sam, office: "secretary" } as Who,
  dee: { userId: U.dee, memberId: M.dee, office: "director" } as Who,
  bob: PERSONAS.owner,
  max: PERSONAS.manager,
  nobody: PERSONAS.nobody,
};

function db(): Db {
  const base = seed();
  const fund = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, status: "active", owner_visible: true, opening_balance: "0.00", ...extra });
  return {
    ...base,
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.pat, organization: ORG, user: U.pat, first_name: "Pat", last_name: "Park", status: "active" },
      { id: M.sam, organization: ORG, user: U.sam, first_name: "Sam", last_name: "Lee", status: "active" },
      { id: M.dee, organization: ORG, user: U.dee, first_name: "Dee", last_name: "Diaz", status: "active" },
      { id: PERSONAS.manager.memberId, organization: ORG, user: PERSONAS.manager.userId, first_name: "Max", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: { projects: true } },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(321), hoa_member: M.pat, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(322), hoa_member: M.sam, title: "secretary", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(323), hoa_member: M.dee, title: "director", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    finance_funds: [
      fund(F.op, { name: "Operating", kind: "operating", sort: 0 }),
      fund(F.res, { name: "Reserve", kind: "reserve", sort: 1 }),
      fund(F.quiet, { name: "Quiet", kind: "other", owner_visible: false, sort: 2 }),
      fund(F.pool, { name: "Pool", kind: "special_assessment", sort: 3, status: "closed" }),
      { ...fund(F.theirs, { name: "Theirs", kind: "reserve" }), organization: OTHER },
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
  list: "#core/server/api/org/funds/transfers/index.get",
  propose: "#core/server/api/org/funds/transfers/index.post",
  done: "#core/server/api/org/funds/transfers/[id]/done.post",
  void: "#core/server/api/org/funds/transfers/[id]/void.post",
  decide: "#core/server/api/org/money/approvals/[id]/decide.post",
  approvals: "#core/server/api/org/money/approvals/index.get",
  approval: "#core/server/api/org/money/approvals/[id].get",
};

const as = (who: Who) => (state.who = who);
const transfers = () => state.db.fund_transfers!;
const status = async (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const propose = (over: Record<string, unknown> = {}, orgId = ORG) =>
  h.propose!(ev({ body: { orgId, transfer: { from_fund: F.op, to_fund: F.res, amount: 5000, reason: "Annual contribution", ...over } } }));
const decide = (approvalId: string, decision: "approve" | "reject") => h.decide!(ev({ params: { id: approvalId }, body: { orgId: ORG, decision } }));
const done = (id: string, extra: Record<string, unknown> = {}) => h.done!(ev({ params: { id }, body: { orgId: ORG, ...extra } }));
const voided = (id: string) => h.void!(ev({ params: { id }, body: { orgId: ORG } }));

/** Ann proposes; returns the transfer and approval ids. */
async function proposed(over: Record<string, unknown> = {}) {
  as(WHO.ann);
  const r = await propose(over);
  return { id: r.transfer.id as string, approval: r.approval.id as string };
}
async function approved() {
  const p = await proposed();
  as(WHO.pat);
  await decide(p.approval, "approve");
  as(WHO.sam);
  expect(await decide(p.approval, "approve")).toMatchObject({ state: "approved" });
  return p;
}

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  const funds = await import("#core/server/utils/funds");
  for (const [k, v] of Object.entries(funds)) vi.stubGlobal(k, v);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  // The level gate is its own test's (addons-check, funds-routes); here every community is at Track.
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("fundsOnFor", async () => true);
  for (const [k, path] of Object.entries(ROUTES)) h[k] = (await import(/* @vite-ignore */ path)).default;
});

beforeEach(() => {
  state.db = db();
  as(WHO.admin);
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
});

describe("gates", () => {
  it("401 signed out; 403 for an owner on every route; a manager needs the billing grant, Projects alone is refused", async () => {
    as(WHO.nobody);
    expect(await status(propose())).toBe(401);
    expect(await status(h.list!(ev({ query: { orgId: ORG } })))).toBe(401);
    as(WHO.bob);
    expect(await status(propose())).toBe(403);
    expect(await status(h.list!(ev({ query: { orgId: ORG } })))).toBe(403);
    expect(await status(done(uuid(1)))).toBe(403);
    expect(await status(voided(uuid(1)))).toBe(403);
    as(WHO.max);
    expect(await status(propose())).toBe(403);
    expect(await status(h.list!(ev({ query: { orgId: ORG } })))).toBe(403);
    expect(await status(done(uuid(1)))).toBe(403);
    expect(await status(voided(uuid(1)))).toBe(403);
    as({ ...WHO.max, grants: { billing: true } } as Who);
    expect(await status(propose())).toBe(200);
    expect(await status(h.list!(ev({ query: { orgId: ORG } })))).toBe(200);
  });

  it("an admin and a board seat propose; another community's admin does not", async () => {
    as(WHO.admin);
    expect(await status(propose())).toBe(200);
    as(WHO.ann);
    expect(await status(propose())).toBe(200);
    as(WHO.admin);
    expect(await status(propose({}, OTHER))).toBe(403);
  });
});

describe("the Approvals page", () => {
  it("shows a transfer's amount, funds and reason on the list and on its own read", async () => {
    const p = await proposed();
    const list = await h.approvals!(ev({ query: { orgId: ORG, view: "open" } }));
    const item = list.approvals.find((a: any) => a.id === p.approval);
    expect(item.kind).toBe("transfer");
    expect(item.subject).toEqual({ type: "transfer", id: p.id, transferKind: "fund_move", from: "Operating", to: "Reserve", amount: 5000, reason: "Annual contribution", status: "proposed" });
    const one = await h.approval!(ev({ params: { id: p.approval }, query: { orgId: ORG } }));
    expect(one.approval.subject).toMatchObject({ type: "transfer", from: "Operating", to: "Reserve", amount: 5000 });
  });
});

describe("proposing", () => {
  it("creates a proposed transfer with an open transfer approval and tells the approvers, not the proposer", async () => {
    as(WHO.ann);
    const r = await propose();
    expect(r.approval).toMatchObject({ state: "pending" });
    expect(transfers()[0]).toMatchObject({ organization: ORG, from_fund: F.op, to_fund: F.res, amount: 5000, status: "proposed", proposed_by: WHO.ann.userId, approval: r.approval.id });
    expect(state.db.money_approvals![0]).toMatchObject({ kind: "transfer", transfer: r.transfer.id, requested_by: WHO.ann.userId, state: "pending", round: 1 });
    const notice = cap.notices.find((n) => n.collection === "money_approvals")!;
    expect(notice.message).toContain("$5,000.00 from Operating to Reserve");
    expect(notice.recipientUserIds).not.toContain(WHO.ann.userId);
    expect(cap.ledger).toEqual([]);
  });

  it("takes what the money is: a fund move unless said, and a bank move all the way to the Ledger", async () => {
    as(WHO.ann);
    await propose();
    expect(transfers()[0]).toMatchObject({ kind: "fund_move" });
    expect(await status(propose({ kind: "loan" }))).toBe(400);
    cap.notices.length = 0;
    const p = await proposed({ kind: "bank_move", reason: "Reserve's share" });
    expect(cap.notices[0].message).toContain("from Operating to Reserve between banks needs your approval");
    expect((await h.list!(ev({ query: { orgId: ORG } }))).transfers.map((t: any) => t.kind).sort()).toEqual(["bank_move", "fund_move"]);
    const one = await h.approval!(ev({ params: { id: p.approval }, query: { orgId: ORG } }));
    expect(one.approval.subject).toMatchObject({ transferKind: "bank_move" });
    as(WHO.pat);
    await decide(p.approval, "approve");
    as(WHO.sam);
    await decide(p.approval, "approve");
    as(WHO.ann);
    await done(p.id, { date: "2026-12-02" });
    expect(cap.ledger.at(-1)!.summary).toContain("$5,000.00 moved between banks, from Operating to Reserve: Reserve's share.");
    expect(cap.ledger.at(-1)!.payload).toMatchObject({ kind: "bank_move" });
  });

  it("refuses the same fund, a closed fund, another community's fund and bad amounts, and writes nothing", async () => {
    as(WHO.ann);
    expect(await status(propose({ to_fund: F.op }))).toBe(400);
    expect(await status(propose({ to_fund: F.pool }))).toBe(400);
    expect(await status(propose({ from_fund: F.pool }))).toBe(400);
    expect(await status(propose({ to_fund: F.theirs }))).toBe(400);
    expect(await status(propose({ from_fund: uuid(999) }))).toBe(400);
    expect(await status(propose({ amount: 0 }))).toBe(400);
    expect(await status(propose({ amount: -5 }))).toBe(400);
    expect(await status(propose({ amount: 10.005 }))).toBe(400);
    expect(await status(propose({ reason: "  " }))).toBe(400);
    expect(transfers()).toEqual([]);
    expect(state.db.money_approvals).toEqual([]);
  });
});

describe("propose → decide → done", () => {
  it("never lets the proposer or an admin decide; two seats approve; done writes the ledger entry", async () => {
    const p = await proposed();
    expect(await status(decide(p.approval, "approve"))).toBe(403); // Ann proposed
    as(WHO.admin);
    expect(await status(decide(p.approval, "approve"))).toBe(403);
    expect(transfers()[0]!.status).toBe("proposed");

    as(WHO.pat);
    expect(await decide(p.approval, "approve")).toMatchObject({ state: "pending", approvals: 1, needed: 2 });
    expect(transfers()[0]!.status).toBe("proposed");
    expect(await status(done(p.id))).toBe(409); // not approved yet
    as(WHO.sam);
    expect(await decide(p.approval, "approve")).toMatchObject({ state: "approved" });
    expect(transfers()[0]).toMatchObject({ status: "approved" });
    expect(state.db.money_approvals![0]).toMatchObject({ state: "approved", decided_at: expect.any(String) });
    // Each decision is a money_decision in the Ledger (board); nothing says the money moved yet.
    expect(cap.ledger.map((e) => e.event_type)).toEqual(["money_decision", "money_decision"]);
    expect(cap.ledger[0].summary).toContain("$5,000.00 from Operating to Reserve");
    expect(cap.ledger.some((e) => e.event_type === "fund_transfer_done")).toBe(false);
    // The proposer and those who can record it are told it was approved.
    const outcome = cap.notices.find((n) => n.collection === "fund_transfers")!;
    expect(outcome.recipientUserIds).toContain(WHO.ann.userId);

    as(WHO.ann);
    const r = await done(p.id, { date: "2026-12-02", reference: "ACH 123" });
    expect(r).toMatchObject({ transfer: { status: "done", date: "2026-12-02", reference: "ACH 123" }, recorded: true });
    expect(transfers()[0]).toMatchObject({ status: "done", date: "2026-12-02", reference: "ACH 123", done_by: WHO.ann.userId });
    const entry = cap.ledger.at(-1)!;
    expect(entry).toMatchObject({ event_type: "fund_transfer_done", visibility: "owners", organization: ORG });
    expect(entry.summary).toContain("$5,000.00 moved from Operating to Reserve: Annual contribution.");
    expect(entry.summary).toContain("Approved by Pat Park (President) and Sam Lee (Secretary)");
    expect(entry.payload).toMatchObject({ transfer_id: p.id, amount: 5000, reference: "ACH 123" });
    // Once only.
    expect(await status(done(p.id))).toBe(409);
    expect(cap.ledger.filter((e) => e.event_type === "fund_transfer_done")).toHaveLength(1);
  });

  it("a transfer with a board-only fund stays board-only in the Ledger", async () => {
    const p = await proposed({ to_fund: F.quiet });
    as(WHO.pat);
    await decide(p.approval, "approve");
    as(WHO.sam);
    await decide(p.approval, "approve");
    as(WHO.ann);
    await done(p.id);
    expect(cap.ledger.at(-1)).toMatchObject({ event_type: "fund_transfer_done", visibility: "board" });
  });

  it("rejection closes the transfer; it can't be recorded or decided again", async () => {
    const p = await proposed();
    as(WHO.pat);
    expect(await decide(p.approval, "reject")).toMatchObject({ state: "rejected" });
    expect(transfers()[0]!.status).toBe("rejected");
    expect(await status(done(p.id))).toBe(409);
    as(WHO.dee);
    expect(await status(decide(p.approval, "approve"))).toBe(409);
    expect(cap.ledger.some((e) => e.event_type === "fund_transfer_done")).toBe(false);
  });

  it("a bank-pair transfer (docs/spec-bank-accounts.md Decided 4) is done when approved, on the later bank row's day; rejected, it is only rejected", async () => {
    const pairOf = (id: string) => {
      Object.assign(transfers().find((t) => t.id === id)!, { source: "bank_pair" });
      state.db.bank_transactions = [
        ...(state.db.bank_transactions ?? []),
        { id: `${id}-out`, organization: ORG, transfer: id, date: "2026-11-30", amount: "-5000.00" },
        { id: `${id}-in`, organization: ORG, transfer: id, date: "2026-12-02", amount: "5000.00" },
        // Another community's row naming the same id is never read.
        { id: `${id}-x`, organization: OTHER, transfer: id, date: "2026-12-09", amount: "5000.00" },
      ];
    };
    const p = await proposed();
    pairOf(p.id);
    as(WHO.pat);
    await decide(p.approval, "approve");
    as(WHO.sam);
    expect(await decide(p.approval, "approve")).toMatchObject({ state: "approved" });
    expect(transfers()[0]).toMatchObject({ status: "done", date: "2026-12-02" });
    expect(cap.ledger.find((e) => e.event_type === "fund_transfer_done")?.payload).toMatchObject({ seen_at_bank: "2026-12-02" });
    expect(await status(done(p.id))).toBe(409);

    const q = await proposed();
    pairOf(q.id);
    as(WHO.pat);
    expect(await decide(q.approval, "reject")).toMatchObject({ state: "rejected" });
    expect(transfers().find((t) => t.id === q.id)).toMatchObject({ status: "rejected" });
  });

  it("refuses to record when a fund was closed after the approval, and defaults the date to today", async () => {
    const p = await approved();
    state.db.finance_funds!.find((f) => f.id === F.res)!.status = "closed";
    as(WHO.ann);
    expect(await status(done(p.id))).toBe(409);
    expect(transfers()[0]!.status).toBe("approved");
    state.db.finance_funds!.find((f) => f.id === F.res)!.status = "active";
    await done(p.id);
    expect(transfers()[0]!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("keeps the record when the Ledger write fails", async () => {
    const p = await approved();
    vi.stubGlobal("writeAuditEntry", async () => {
      throw new Error("down");
    });
    as(WHO.ann);
    expect(await done(p.id)).toMatchObject({ recorded: false });
    expect(transfers()[0]!.status).toBe("done");
    vi.stubGlobal("writeAuditEntry", async (entry: any) => (cap.ledger.push(entry), "led"));
  });

  it("another community's transfer is 404 on done and void", async () => {
    state.db.fund_transfers!.push({ id: uuid(800), organization: OTHER, from_fund: F.theirs, to_fund: F.theirs, amount: "1.00", status: "approved", reason: "x" });
    as(WHO.ann);
    expect(await status(done(uuid(800)))).toBe(404);
    expect(await status(voided(uuid(800)))).toBe(404);
  });
});

describe("voiding", () => {
  it("voids an undecided proposal at once and closes its approval", async () => {
    const p = await proposed();
    expect(await voided(p.id)).toEqual({ voided: true });
    expect(transfers()[0]!.status).toBe("void");
    expect(state.db.money_approvals![0]!.state).toBe("superseded");
    as(WHO.pat);
    expect(await status(decide(p.approval, "approve"))).toBe(409);
  });

  it("refuses once anyone has decided, and for an approved or done transfer", async () => {
    const p = await proposed();
    as(WHO.pat);
    await decide(p.approval, "approve");
    as(WHO.ann);
    expect(await status(voided(p.id))).toBe(409);
    as(WHO.sam);
    await decide(p.approval, "approve");
    as(WHO.ann);
    expect(await status(voided(p.id))).toBe(409);
    await done(p.id);
    expect(await status(voided(p.id))).toBe(409);
  });
});

describe("the list", () => {
  it("shows the community's transfers with fund names and approval state, to money:read only", async () => {
    const p = await proposed();
    state.db.fund_transfers!.push({ id: uuid(801), organization: OTHER, from_fund: F.theirs, to_fund: F.theirs, amount: "1.00", status: "done", reason: "theirs" });
    as(WHO.pat);
    const r = await h.list!(ev({ query: { orgId: ORG } }));
    expect(r.transfers).toHaveLength(1);
    expect(r.transfers[0]).toMatchObject({ id: p.id, from_name: "Operating", to_name: "Reserve", amount: 5000, status: "proposed", approval: { id: p.approval } });
  });
});
