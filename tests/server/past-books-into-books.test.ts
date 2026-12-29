/**
 * Past Years into the books (docs/spec-past-books.md §9, package PB.7). The
 * books opened on 2027-01-01 with $20,000.00 under review; 2026 was rebuilt
 * from statements: dues $380 a month to Operating, a special assessment with
 * no account of its own typed at $8,000.00 on its first day. Homes 1–5 paid
 * $100.00 × n short; home 6 paid $380.00 ahead for January; home 7 paid $400.00
 * ahead and PB.A's pasted list already credited it; home 8 paid $800.00 ahead
 * and the pasted list credited $420.00.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { booksRowsFrom, checkBooks } from "#core/shared/money/books-check";
import { heldHomes, paidAheadBatchOf } from "#core/shared/money/paid-ahead";
import { allocatePayment, creditChargeOf } from "#core/shared/funds/allocate";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const U = { pat: uuid(301), sam: uuid(302) };
const M = { pat: uuid(311), sam: uuid(312) };
const DOC = uuid(802);
const KEEPER = { userId: uuid(306), memberId: uuid(316), grants: { bookkeeper: true } } as Who;
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  pat: { userId: U.pat, memberId: M.pat, office: "president" } as Who,
  sam: { userId: U.sam, memberId: M.sam, office: "secretary" } as Who,
};
const HOMES = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const owner = (n: number) => uuid(3000 + n);
const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);

/** One Zelle row per home for 2026's dues: homes 1–5 short by $100 × n in December. */
function duesRow(n: number) {
  const short = n <= 5 ? 10_000 * n : 0;
  const months = MONTHS.map((m, i) => ({ month: m, cents: i === 11 ? 38_000 - short : 38_000 }));
  const cents = months.reduce((s, m) => s + m.cents, 0);
  return {
    row: { id: `d${n}`, organization: ORG, account: "chk", source: "upload", external_id: `upload:d${n}`, date: "2026-06-01", amount: cents / 100, name: `ZELLE ${n}`, pending: false, removed_at: null, match_kind: "none", unit: `u${n}` },
    line: { id: `ld${n}`, organization: ORG, row: `d${n}`, past_year: "py26", position: 0, amount: cents / 100, kind: "owner_payment", unit: `u${n}`, fund: "f-op", category: "dues", for_months: months, months_by: "rule", confirmed_by: PERSONAS.admin.userId },
  };
}
function aheadRow(n: number, dollars: number) {
  return {
    row: { id: `a${n}`, organization: ORG, account: "chk", source: "upload", external_id: `upload:a${n}`, date: "2026-12-20", amount: dollars, name: `ZELLE AHEAD ${n}`, pending: false, removed_at: null, match_kind: "none", unit: `u${n}` },
    line: { id: `la${n}`, organization: ORG, row: `a${n}`, past_year: "py26", position: 0, amount: dollars, kind: "paid_ahead", unit: `u${n}`, fund: null, for_months: [{ month: "2027-01", cents: dollars * 100 }], confirmed_by: PERSONAS.admin.userId },
  };
}

function db(): Db {
  const base = seed();
  const rows = [...HOMES.map(duesRow), aheadRow(6, 380), aheadRow(7, 400), aheadRow(8, 800)];
  const fund = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, status: "active", opening_balance_date: "2027-01-01", date_created: "2026-06-01", ...extra });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG
        ? { ...o, name: "Acme", books_start_date: "2027-01-01", fiscal_year_start_month: 1, timezone: "America/New_York", is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track", funds: true } }
        : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.pat, organization: ORG, user: U.pat, first_name: "Pat", last_name: "Park", status: "active" },
      { id: M.sam, organization: ORG, user: U.sam, first_name: "Sam", last_name: "Lee", status: "active" },
      { id: KEEPER.memberId, organization: ORG, user: KEEPER.userId, first_name: "Kay", last_name: "Books", status: "active", role: ROLE.pm, manager_permissions: { bookkeeper: true } },
      ...HOMES.map((n) => ({ id: owner(n), organization: ORG, user: null, first_name: "Owner", last_name: `${n}`, status: "active" })),
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(321), hoa_member: M.pat, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(322), hoa_member: M.sam, title: "secretary", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    hoa_units: HOMES.map((n) => ({ id: `u${n}`, organization: ORG, unit_number: String(n), dues_rate: null, voting_weight: null })),
    hoa_member_units: HOMES.map((n) => ({ id: n, member_id: owner(n), unit_id: `u${n}`, member_type: "owner", status: "published" })),
    finance_funds: [
      fund("f-op", { name: "Operating", kind: "operating", opening_balance: "40000.00" }),
      fund("f-sa", { name: "Special assessment", kind: "special_assessment", opening_balance: "0.00" }),
    ],
    books_openings: [{
      id: uuid(801), organization: ORG, state: "open", opened_at: "2026-12-10T12:00:00Z",
      statement_lines: [{ label: "Checking", mask: "6789", endingCents: 6_000_000, unclearedCents: 0, inTransitCents: 0 }],
      statement_total: "60000.00", under_review_opening: "20000.00",
      fund_lines: [{ fundId: "f-op", cents: 4_000_000 }], files: [DOC], note: null,
    }],
    bank_accounts: [{ id: "chk", organization: ORG, connection: null, external_id: "manual:x", name: "Operating checking", mask: "6789", status: "statements", fund: "f-op" }],
    bank_transactions: rows.map((r) => r.row),
    bank_statement_imports: [],
    bank_row_lines: rows.map((r) => r.line),
    past_years: [{ id: "py26", organization: ORG, year: 2026, scope_key: `${ORG}:2026`, source: "statements", state: "working", opening_funds: { "f-sa": 800_000 } }],
    past_rates: [{ id: "r1", organization: ORG, from_month: "2026-01", stream: "dues", scope: "all", units: [], method: "equal", amount: 380, frequency: "monthly", title: "Dues", fund_lines: [{ fundId: "f-op", cents: 38_000 }] }],
    // PB.A's pasted list, posted: $400.00 on home 7, $420.00 on home 8.
    opening_adjustments: [
      { id: "pa7", organization: ORG, kind: "owner", amount: "-400.00", fees_amount: "0.00", member: owner(7), unit: "u7", year: 2027, reason: "Paid before Jan 1, 2027", document: DOC, status: "posted", approval: "ap-pa", posted_at: "2026-12-03T12:00:00Z", client_key: "pasted:1" },
      { id: "pa8", organization: ORG, kind: "owner", amount: "-420.00", fees_amount: "0.00", member: owner(8), unit: "u8", year: 2027, reason: "Paid before Jan 1, 2027", document: DOC, status: "posted", approval: "ap-pa", posted_at: "2026-12-03T12:00:00Z", client_key: "pasted:2" },
    ],
    money_approvals: [{
      id: "ap-pa", organization: ORG, kind: "opening", state: "approved", amount: "-820.00", opening_adjustment: "pa7",
      lines: { paidAhead: true, hold: true, items: [{ adjustmentId: "pa7", memberId: owner(7), unitId: "u7", cents: 40_000 }, { adjustmentId: "pa8", memberId: owner(8), unitId: "u8", cents: 42_000 }] },
    }],
    payment_requests: [],
    payment_transactions: [
      { id: "tx-pa7", organization: ORG, member: owner(7), amount: "400.00", method: "credit_memo", status: "succeeded", stripe_payment_intent_id: "opening_pa7" },
      { id: "tx-pa8", organization: ORG, member: owner(8), amount: "420.00", method: "credit_memo", status: "succeeded", stripe_payment_intent_id: "opening_pa8" },
    ],
    payment_allocations: [
      { id: "al-pa7", organization: ORG, member: owner(7), fund: "f-op", kind: "credit", amount: "400.00", transaction: "tx-pa7", date: "2026-12-03" },
      { id: "al-pa8", organization: ORG, member: owner(8), fund: "f-op", kind: "credit", amount: "420.00", transaction: "tx-pa8", date: "2026-12-03" },
    ],
    payment_expenses: [],
    fund_transfers: [],
    money_approval_decisions: [],
    quickbooks_links: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const AT = "#core/server/api/org/past-books/years/[year]";
const ROUTES = {
  books: `${AT}/books.get`,
  adjust: `${AT}/adjustments.post`,
  bring: `${AT}/brought-forward.post`,
  ahead: `${AT}/paid-ahead.post`,
  close: `${AT}/close.post`,
  reopen: `${AT}/reopen.post`,
  setLines: "#core/server/api/org/past-books/rows/[id]/lines.put",
  opening: "#core/server/api/org/money/opening/index.get",
  single: "#core/server/api/org/money/opening/adjustments/index.post",
  decide: "#core/server/api/org/money/approvals/[id]/decide.post",
  share: `${AT}/share.post`,
  withdraw: "#core/server/api/org/money/opening/adjustments/[id]/withdraw.post",
  withdrawList: "#core/server/api/org/money/opening/paid-ahead/[approvalId]/withdraw.post",
  hold: "#core/server/api/org/money/opening/paid-ahead/[approvalId]/hold.post",
};

const as = (who: Who) => (state.who = who);
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason }));
let k = 0;
const key = () => `key-pb7-${++k}-xxxx`;
const year = (y = 2026) => ({ year: String(y) });
const books = (y = 2026) => h.books!(ev({ params: year(y), query: { orgId: ORG } }));
const adjust = (body: Record<string, unknown>, y = 2026) => h.adjust!(ev({ params: year(y), body: { orgId: ORG, clientKey: key(), documentId: DOC, ...body } }));
const bring = (body: Record<string, unknown> = {}) => h.bring!(ev({ params: year(), body: { orgId: ORG, clientKey: key(), documentId: DOC, ...body } }));
const ahead = (body: Record<string, unknown> = {}) => h.ahead!(ev({ params: year(), body: { orgId: ORG, clientKey: key(), ...body } }));
const close = () => h.close!(ev({ params: year(), body: { orgId: ORG } }));
const reopen = (reason: string) => h.reopen!(ev({ params: year(), body: { orgId: ORG, reason } }));
const decide = (approvalId: string, decision: "approve" | "reject") => h.decide!(ev({ params: { id: approvalId }, body: { orgId: ORG, decision } }));
async function approve(approvalId: string) {
  const was = state.who;
  as(WHO.pat);
  await decide(approvalId, "approve");
  as(WHO.sam);
  const r = await decide(approvalId, "approve");
  as(was);
  return r;
}
const booksCheck = () => {
  const d = state.db;
  const read = {
    org: d.hoa_organizations!.filter((o) => o.id === ORG),
    funds: d.finance_funds,
    transactions: d.payment_transactions,
    allocations: d.payment_allocations,
    charges: d.payment_requests,
    opening: d.books_openings,
    openingAdjustments: d.opening_adjustments,
    openingApprovals: d.money_approvals,
    pastYears: d.past_years,
    pastRows: d.bank_transactions,
    pastLines: d.bank_row_lines!.map((l) => ({ ...l, row: d.bank_transactions!.find((r) => r.id === l.row) })),
    pastImports: d.bank_statement_imports,
  } as Record<string, any[]>;
  return checkBooks(booksRowsFrom(read), { mode: "test" }).rules.filter((r) => r.rule === 20 || r.rule === 23);
};
/** Every rule that fails, for comparing before and after. */
const failingRules = () => {
  const d = state.db;
  const read = {
    org: d.hoa_organizations!.filter((o) => o.id === ORG), funds: d.finance_funds, transactions: d.payment_transactions, allocations: d.payment_allocations, charges: d.payment_requests,
    opening: d.books_openings, openingAdjustments: d.opening_adjustments, openingApprovals: d.money_approvals, pastYears: d.past_years, pastRows: d.bank_transactions,
    pastLines: d.bank_row_lines!.map((l) => ({ ...l, row: d.bank_transactions!.find((r) => r.id === l.row) })), pastImports: d.bank_statement_imports,
  } as Record<string, any[]>;
  return checkBooks(booksRowsFrom(read), { mode: "test" }).rules.filter((r) => r.failures.length).map((r) => ({ rule: r.rule, failures: r.failures }));
};

beforeAll(async () => {
  vi.stubGlobal("useRuntimeConfig", () => ({ public: {} }));
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  const funds = await import("#core/server/utils/funds");
  for (const [k2, v] of Object.entries(funds)) vi.stubGlobal(k2, v);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("fundsOnFor", async () => true);
  vi.stubGlobal("addOrgStorageUsage", async () => undefined);
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  const addons = await import("#core/server/utils/addons");
  vi.stubGlobal("orgGateSpecs", addons.orgGateSpecs);
  vi.stubGlobal("rememberOrgGate", () => null);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  for (const [name, path] of Object.entries(ROUTES)) h[name] = (await import(/* @vite-ignore */ path)).default;
});

afterEach(() => vi.useRealTimers());

// 2026 is over: a month is shared once it has ended.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-05T15:00:00Z"));
  state.db = db();
  as(WHO.admin);
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
});

describe("what the year proposes", () => {
  it("per fund, per home, and paid ahead net of PB.A's pasted list", async () => {
    const a = await books();
    expect(a).toMatchObject({ isLastYear: true, booksOpen: true, canAsk: true, closed: false });
    expect(a.adjustments.funds.find((f: any) => f.fundId === "f-sa")).toMatchObject({ shouldHoldCents: 800_000, openingNowCents: 0, proposedCents: 800_000, state: "ask" });
    expect(a.broughtForward.map((p: any) => [p.label, p.proposedCents, p.state])).toEqual([1, 2, 3, 4, 5].map((n) => [`Unit ${n}`, 10_000 * n, "ask"]));
    expect(a.paidAhead.map((p: any) => [p.unitId, p.worksheetCents, p.creditedCents, p.proposedCents, p.state])).toEqual([
      ["u6", 38_000, 0, 38_000, "ask"],
      ["u7", 40_000, 40_000, 0, "credited"],
      ["u8", 80_000, 42_000, 38_000, "ask"],
    ]);
    expect(a.paidAhead.find((p: any) => p.unitId === "u7").creditedWords).toBe("Credited on Dec 3, 2026 (pasted list)");
  });

  it("PB.A's batch still reads: its hold, rule 20 and rule 23 are green", async () => {
    expect(paidAheadBatchOf(state.db.money_approvals![0]!.lines)).toMatchObject({ paidAhead: true, hold: true, items: [{ cents: 40_000 }, { cents: 42_000 }] });
    expect(heldHomes([{ kind: "owner", status: "proposed", amount: "-1.00", member: "m", unit: "u", approval: { lines: { batch: "paid_ahead", hold: true, items: [] } } }]).size).toBe(1);
    expect(booksCheck().map((r) => [r.rule, r.failures])).toEqual([[20, []], [23, []]]);
  });

  it("asks only from the year before the start, with the books open, by admins and the Treasurer", async () => {
    state.db.past_years!.push({ id: "py25", organization: ORG, year: 2025, scope_key: `${ORG}:2025`, source: "statements", state: "working" });
    expect(await refused(adjust({ fundId: "f-sa" }, 2025))).toMatchObject({ status: 409, reason: "not_last_year" });
    as(KEEPER);
    expect((await refused(adjust({ fundId: "f-sa" }))).status).toBe(403);
    expect((await books()).canAsk).toBe(false);
    as(WHO.admin);
    state.db.books_openings![0]!.state = "draft";
    expect(await refused(bring())).toMatchObject({ status: 409, reason: "books_not_open" });
    expect(state.db.opening_adjustments).toHaveLength(2);
  });
});

describe("Ask for an Adjustment", () => {
  it("an approved $8,000.00 adjustment moves the line under review into the fund", async () => {
    as(WHO.ann);
    const asked = await adjust({ fundId: "f-sa" });
    const row = state.db.opening_adjustments!.find((x) => x.id === asked.adjustment.id)!;
    expect(row).toMatchObject({ kind: "fund", fund: "f-sa", amount: 8000, year: 2026, reason: "From bank statements, 2026", document: DOC, past_year: "py26", status: "proposed" });
    expect(row.worksheet_snapshot).toMatchObject({ source: "past_books", year: 2026, shouldHoldCents: 800_000, openingFrom: "typed", amountCents: 800_000 });
    expect(asked.adjustment.phrase).toBe("Move $8,000.00 from the opening under review to Special assessment (2026, from the past-books worksheet)");
    expect((await books()).adjustments.funds.find((f: any) => f.fundId === "f-sa").state).toBe("waiting");

    const before = await h.opening!(ev({ query: { orgId: ORG } }));
    expect(before.underReviewCents).toBe(2_000_000);
    await approve(asked.approval.id);
    expect(state.db.opening_adjustments!.find((x) => x.id === asked.adjustment.id)!.status).toBe("posted");
    expect(state.db.finance_funds!.find((f) => f.id === "f-sa")!.opening_balance).toBe(8000);
    const after = await h.opening!(ev({ query: { orgId: ORG } }));
    expect(after.underReviewCents).toBe(1_200_000);
    expect(booksCheck().map((r) => [r.rule, r.failures])).toEqual([[20, []], [23, []]]);
    expect((await books()).adjustments.funds.find((f: any) => f.fundId === "f-sa")).toMatchObject({ state: "matches", posted: [{ cents: 800_000 }] });
  });

  it("attaches the year summary as a PDF when no document is named", async () => {
    as(WHO.ann);
    const asked = await h.adjust!(ev({ params: year(), body: { orgId: ORG, clientKey: key(), fundId: "f-sa", amount: 1000 } }));
    const doc = state.db.opening_adjustments!.find((x) => x.id === asked.adjustment.id)!.document;
    expect(doc).toBeTruthy();
    expect(doc).not.toBe(DOC);
    expect(state.db.directus_files!.find((f) => f.id === doc)).toMatchObject({ type: "application/pdf" });
  });
});

describe("Bring Forward Balances", () => {
  it("five homes in one batch read as 4.11's single ones once approved", async () => {
    as(WHO.ann);
    const r = await bring();
    expect(r.count).toBe(5);
    expect(r.phrase).toBe("Bring forward balances for 5 homes, $1,500.00 (owed before Jan 1, 2027)");
    const approvals = state.db.money_approvals!.filter((x) => x.id !== "ap-pa");
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ kind: "opening", amount: 1500, lines: { batch: "brought_forward" } });
    expect(cap.notices.filter((n) => n.collection === "money_approvals" || /approv/i.test(n.subject ?? ""))).not.toHaveLength(0);
    await approve(r.approval.id);

    const lines = state.db.opening_adjustments!.filter((x) => x.approval === r.approval.id);
    expect(lines.map((l) => [l.unit, l.status, l.worksheet_snapshot.amountCents])).toEqual([1, 2, 3, 4, 5].map((n) => [`u${n}`, "posted", 10_000 * n]));
    const charges = state.db.payment_requests!;
    expect(charges).toHaveLength(5);

    // A single 4.11 balance for home 9, the same way, for comparison.
    const single = await h.single!(ev({ body: { orgId: ORG, clientKey: key(), kind: "owner", memberId: owner(9), unitId: "u9", amount: 100, feesAmount: 0, year: 2026, reason: "Owed before Jan 1, 2027", documentId: DOC } }));
    await approve(single.approval.id);
    const shape = (c: any) => ({ ...c, id: undefined, member: undefined, unit: undefined, amount: undefined, amount_remaining: undefined, source_id: undefined, dedupe_key: String(c.dedupe_key).replace(/:[^:]+:/, ":x:"), description: undefined, date_created: undefined, user_created: undefined });
    const one = charges.find((c) => c.unit === "u1")!;
    const theirs = state.db.payment_requests!.find((c) => c.unit === "u9")!;
    expect(shape(one)).toEqual(shape(theirs));
    expect(one).toMatchObject({ request_type: "balance_forward", source: "opening", title: "Balance brought forward", amount: 100, due_date: expect.any(String) });

    const record = await h.opening!(ev({ query: { orgId: ORG } }));
    const singles = record.adjustments.filter((a: any) => a.kind === "owner" && a.status === "posted");
    expect(singles).toHaveLength(6);
    expect(singles.map((a: any) => a.phrase)).toContain("Bring forward $100.00 owed by Owner 1 (2026, from the past-books worksheet)");
    expect(booksCheck().map((r2) => [r2.rule, r2.failures])).toEqual([[20, []], [23, []]]);
    // Home 9 owed nothing by the statements: its single balance is for a person to look at.
    expect((await books()).broughtForward.map((p: any) => [p.unitId, p.state])).toEqual([...[1, 2, 3, 4, 5].map((n) => [`u${n}`, "brought"]), ["u9", "more_than_owed"]]);
  });

  it("a home asked for and not yet approved reads Waiting for the board; a second ask proposes only what is left", async () => {
    as(WHO.ann);
    await bring({ unitIds: ["u3"] });
    const a = await books();
    expect(a.broughtForward.find((p: any) => p.unitId === "u3")).toMatchObject({ state: "waiting", alreadyCents: 30_000 });
    expect(await refused(bring({ unitIds: ["u3"] }))).toMatchObject({ status: 422, reason: "not_proposed" });
    expect((await bring()).count).toBe(4);
  });
});

describe("Post Paid-Ahead Credits", () => {
  it("credits only what PB.A has not, as one paid-ahead list", async () => {
    as(WHO.ann);
    const r = await ahead();
    expect(r.count).toBe(2);
    const ap = state.db.money_approvals!.find((x) => x.id === r.approval.id)!;
    expect(ap).toMatchObject({ amount: -760, lines: { batch: "paid_ahead", hold: true } });
    expect(paidAheadBatchOf(ap.lines)!.items.map((i) => [i.unitId, i.cents])).toEqual([["u6", 38_000], ["u8", 38_000]]);
    await approve(r.approval.id);
    const lines = state.db.opening_adjustments!.filter((x) => x.approval === r.approval.id);
    expect(lines.map((l) => [l.unit, Number(l.amount), l.status, l.past_year])).toEqual([["u6", -380, "posted", "py26"], ["u8", -380, "posted", "py26"]]);
    expect(state.db.payment_transactions!.filter((t) => String(t.stripe_payment_intent_id).startsWith("opening_"))).toHaveLength(4);
    expect(booksCheck().map((x) => [x.rule, x.failures])).toEqual([[20, []], [23, []]]);
    const after = await books();
    expect(after.paidAhead.every((p: any) => p.state === "credited")).toBe(true);
    expect(after.paidAhead.find((p: any) => p.unitId === "u8").creditedWords).toMatch(/from bank statements/);
  });

  it("never takes a credit back", async () => {
    state.db.bank_row_lines!.find((l) => l.id === "la7")!.amount = 300;
    state.db.bank_transactions!.find((r) => r.id === "a7")!.amount = 300;
    const a = await books();
    expect(a.paidAhead.find((p: any) => p.unitId === "u7")).toMatchObject({ state: "less_than_credited", proposedCents: 0 });
    as(WHO.ann);
    await ahead();
    expect(state.db.opening_adjustments!.filter((x) => x.unit === "u7")).toHaveLength(1);
  });
});

describe("closing and reopening a year", () => {
  it("refuses with an adjustment waiting, or a row not labelled; closed, it refuses labels", async () => {
    as(WHO.ann);
    const asked = await adjust({ fundId: "f-sa" });
    expect(await refused(close())).toMatchObject({ status: 409, reason: "open_adjustment" });
    await approve(asked.approval.id);
    state.db.bank_transactions!.push({ id: "x1", organization: ORG, account: "chk", source: "upload", external_id: "upload:x1", date: "2026-03-03", amount: 55, name: "DEPOSIT", pending: false, removed_at: null, match_kind: "none" });
    expect(await refused(close())).toMatchObject({ status: 409, reason: "not_labelled" });
    state.db.bank_transactions = state.db.bank_transactions!.filter((r) => r.id !== "x1");

    expect(await close()).toMatchObject({ closed: true });
    expect(state.db.past_years![0]).toMatchObject({ state: "closed", closed_by: WHO.ann.userId });
    expect(cap.ledger.at(-1)).toMatchObject({ event_type: "past_year_closed", summary: expect.stringContaining("2026 in Past Years closed by") });
    const label = await refused(h.setLines!(ev({ params: { id: "d1" }, body: { orgId: ORG, lines: [{ amount: 4460, kind: "owner_payment", unit: "u1" }] } })));
    expect(label).toMatchObject({ status: 409 });
    expect((await books()).closedWords).toMatch(/^Closed .+ by /);
  });

  it("only an admin reopens, with a reason; posted adjustments stay", async () => {
    state.db.past_years![0]!.state = "closed";
    state.db.past_years![0]!.closed_at = "2027-02-02T12:00:00Z";
    as(WHO.ann);
    expect((await refused(reopen("Wrong home on a March deposit"))).status).toBe(403);
    as(WHO.admin);
    expect(await refused(reopen("  "))).toMatchObject({ status: 422, reason: "no_reason" });
    expect(await reopen("Wrong home on a March deposit")).toEqual({ closed: false });
    expect(state.db.past_years![0]).toMatchObject({ state: "working", closed_at: null, reopened_reason: "Wrong home on a March deposit" });
    expect(cap.ledger.at(-1)).toMatchObject({ event_type: "past_year_reopened", summary: expect.stringContaining("Wrong home on a March deposit") });
    expect(state.db.opening_adjustments!.filter((x) => x.status === "posted")).toHaveLength(2);
  });
});

describe("balances brought forward by fund (PB.7b)", () => {
  /**
   * The driving case's two streams: dues $380.00 to Operating and an
   * assessment $120.00 a month to the Special assessment. Every home paid the
   * assessment in full but home 1, which paid $640.00 of $1,440.00; home 1's
   * dues are $1,200.00 behind. Home 10 has no rate for 2026 (every month typed
   * as owing nothing) and $120.00 owed on the first day.
   */
  function withAssessment() {
    const d = state.db;
    d.past_rates!.push({ id: "r2", organization: ORG, from_month: "2026-01", stream: "assessment", scope: "all", units: [], method: "equal", amount: 120, frequency: "monthly", title: "Special assessment", fund_lines: [{ fundId: "f-sa", cents: 12_000 }] });
    const l1 = d.bank_row_lines!.find((l) => l.id === "ld1")!;
    l1.for_months = MONTHS.map((m, i) => ({ month: m, cents: i >= 9 ? 0 : i === 8 ? 32_000 : 38_000 })).filter((m) => m.cents);
    l1.amount = l1.for_months.reduce((s: number, m: any) => s + m.cents, 0) / 100;
    d.bank_transactions!.find((r) => r.id === "d1")!.amount = l1.amount;
    for (const n of HOMES) {
      const months = MONTHS.map((m, i) => ({ month: m, cents: n === 1 ? (i < 5 ? 12_000 : i === 5 ? 4_000 : 0) : 12_000 })).filter((m) => m.cents);
      const dollars = months.reduce((s, m) => s + m.cents, 0) / 100;
      d.bank_transactions!.push({ id: `s${n}`, organization: ORG, account: "chk", source: "upload", external_id: `upload:s${n}`, date: "2026-07-01", amount: dollars, name: `ZELLE SA ${n}`, pending: false, removed_at: null, match_kind: "none", unit: `u${n}` });
      d.bank_row_lines!.push({ id: `ls${n}`, organization: ORG, row: `s${n}`, past_year: "py26", position: 0, amount: dollars, kind: "owner_payment", unit: `u${n}`, fund: "f-sa", category: "special_assessment", for_months: months, months_by: "rule", confirmed_by: PERSONAS.admin.userId });
    }
    d.hoa_units!.push({ id: "u10", organization: ORG, unit_number: "10", dues_rate: null, voting_weight: null });
    d.hoa_members!.push({ id: owner(10), organization: ORG, user: null, first_name: "Owner", last_name: "10", status: "active" });
    d.hoa_member_units!.push({ id: 10, member_id: owner(10), unit_id: "u10", member_type: "owner", status: "published" });
    Object.assign(d.past_years![0]!, { opening_owed: { u10: 12_000 }, overrides: { u10: Object.fromEntries(MONTHS.map((m) => [m, null])) } });
  }

  it("a home behind $1,200.00 of dues and $800.00 of the assessment starts with each in its fund", async () => {
    withAssessment();
    const a = await books();
    const one = a.broughtForward.find((p: any) => p.unitId === "u1");
    expect(one).toMatchObject({ proposedCents: 200_000, fallback: null, funds: [{ fundId: "f-op", name: "Operating", cents: 120_000 }, { fundId: "f-sa", name: "Special assessment", cents: 80_000 }] });
    expect(a.broughtForward.find((p: any) => p.unitId === "u2").funds).toEqual([{ fundId: "f-op", name: "Operating", cents: 20_000 }]);
    expect(a.broughtForward.find((p: any) => p.unitId === "u10")).toMatchObject({ proposedCents: 12_000, fallback: "no_rate", fallbackWords: "Unit 10 has no past rate: its $120.00 is brought forward to Operating." });

    as(WHO.ann);
    const r = await bring();
    expect(r).toMatchObject({ count: 6, lines: 7, toOperating: [{ unitId: "u10", reason: "no_rate" }] });
    expect(r.phrase).toBe("Bring forward balances for 6 homes, $3,520.00 (owed before Jan 1, 2027)");
    const approvals = state.db.money_approvals!.filter((x) => x.id !== "ap-pa");
    expect(approvals).toHaveLength(1);
    expect(approvals[0]!.lines.items.filter((i: any) => i.unitId === "u1").map((i: any) => [i.cents, i.fundId ?? null])).toEqual([[120_000, null], [80_000, "f-sa"]]);
    const lines = state.db.opening_adjustments!.filter((x) => x.approval === r.approval.id && x.unit === "u1");
    expect(lines.map((l) => [l.fund, Number(l.amount), l.worksheet_snapshot.amountCents, l.worksheet_snapshot.fundId])).toEqual([[null, 1200, 120_000, "f-op"], ["f-sa", 800, 80_000, "f-sa"]]);

    expect(failingRules()).toEqual([]);
    // Seven lines, one ask: Close names one waiting, not seven.
    const shut = await h.close!(ev({ params: year(), body: { orgId: ORG } })).catch((e: any) => e);
    expect(shut.statusCode).toBe(409);
    expect(String(shut.message)).toContain("1 adjustment asked from this year is waiting for the board.");
    await approve(r.approval.id);
    // Every books rule, the fund balances among them, agrees once the lines post.
    expect(failingRules()).toEqual([]);
    const charges = state.db.payment_requests!.filter((c) => c.unit === "u1");
    expect(charges.map((c) => [c.fund, c.amount, c.request_type])).toEqual([["f-op", 1200, "balance_forward"], ["f-sa", 800, "balance_forward"]]);
    expect(state.db.payment_requests!.find((c) => c.unit === "u10")).toMatchObject({ fund: "f-op", amount: 120 });
    // A later payment against the assessment's brought-forward charge fills the Special assessment.
    const owed = charges.map((c) => creditChargeOf(c));
    const pay = allocatePayment({ amountCents: 150_000, charges: owed, operatingFundId: "f-op" });
    expect(pay.lines.map((l) => [l.fundId, l.amountCents])).toEqual([["f-op", 120_000], ["f-sa", 30_000]]);
    expect(booksCheck().map((x) => [x.rule, x.failures])).toEqual([[20, []], [23, []]]);
    expect((await books()).broughtForward.find((p: any) => p.unitId === "u1")).toMatchObject({ state: "brought", alreadyCents: 200_000 });

    // The opening record reads them as 4.11's single balances, the assessment's named.
    const record = await h.opening!(ev({ query: { orgId: ORG } }));
    expect(record.adjustments.filter((x: any) => x.kind === "owner" && x.status === "posted").map((x: any) => x.phrase)).toEqual(
      expect.arrayContaining(["Bring forward $1,200.00 owed by Owner 1 (2026, from the past-books worksheet)", "Bring forward $800.00 owed by Owner 1 to Special assessment (2026, from the past-books worksheet)"]),
    );
  });

  it("4.11's single brought-forward takes a fund, and posts its charge there", async () => {
    as(WHO.ann);
    const single = await h.single!(ev({ body: { orgId: ORG, clientKey: key(), kind: "owner", fundId: "f-sa", memberId: owner(9), unitId: "u9", amount: 240, feesAmount: 0, year: 2026, reason: "Assessment owed before Jan 1, 2027", documentId: DOC } }));
    expect(single.adjustment.phrase).toBe("Bring forward $240.00 owed by Owner 9 to Special assessment (2026, confirmed by the accountant)");
    await approve(single.approval.id);
    expect(state.db.payment_requests!.find((c) => c.unit === "u9")).toMatchObject({ fund: "f-sa", amount: 240, request_type: "balance_forward" });
    expect(await refused(h.single!(ev({ body: { orgId: ORG, clientKey: key(), kind: "owner", fundId: "f-sa", memberId: owner(9), unitId: "u9", amount: -50, year: 2026, reason: "Paid ahead", documentId: DOC } })))).toMatchObject({ status: 422 });
  });
});

describe("the Secretary keeps the records (PB.9c)", () => {
  const withdraw = (id: string) => h.withdraw!(ev({ params: { id }, body: { orgId: ORG } }));
  const withdrawList = (approvalId: string) => h.withdrawList!(ev({ params: { approvalId }, body: { orgId: ORG } }));
  const hold = (approvalId: string, on: boolean) => h.hold!(ev({ params: { approvalId }, body: { orgId: ORG, hold: on } }));
  const share = () => h.share!(ev({ params: year(), body: { orgId: ORG, through: "2026-12", was: null } }));
  const single = () => h.single!(ev({ body: { orgId: ORG, clientKey: key(), kind: "fund", fundId: "f-sa", amount: 100, year: 2026, reason: "Confirmed by the accountant", documentId: DOC } }));
  /** Two of the committee who did not ask. */
  async function approveOthers(approvalId: string) {
    for (const who of [WHO.ann, WHO.pat]) {
      as(who);
      await decide(approvalId, "approve");
    }
  }

  it("asks for an adjustment, cannot approve it, and the board's two post it", async () => {
    as(WHO.sam);
    expect((await books()).canAsk).toBe(true);
    const asked = await adjust({ fundId: "f-sa" });
    expect((await refused(decide(asked.approval.id, "approve"))).status).toBe(403);
    expect((await h.opening!(ev({ query: { orgId: ORG } }))).canWrite).toBe(false);
    await approveOthers(asked.approval.id);
    expect(state.db.opening_adjustments!.find((x) => x.id === asked.adjustment.id)!.status).toBe("posted");
  });

  it("brings balances forward, posts paid-ahead credits, closes and shares a year", async () => {
    // Share needs every owner's start date.
    for (const l of state.db.hoa_member_units!) l.start_date = "2010-01-01";
    as(WHO.sam);
    const brought = await bring();
    expect((await refused(decide(brought.approval.id, "approve"))).status).toBe(403);
    const credits = await ahead();
    await approveOthers(brought.approval.id);
    await approveOthers(credits.approval.id);
    as(WHO.sam);
    expect(await close()).toMatchObject({ closed: true });
    expect(await share()).toMatchObject({ shared: true });
  });

  it("withdraws a worksheet ask and holds a worksheet list's notices", async () => {
    as(WHO.sam);
    const asked = await adjust({ fundId: "f-sa" });
    expect(await withdraw(asked.adjustment.id)).toEqual({ withdrawn: true });
    const credits = await ahead();
    const list = (await h.opening!(ev({ query: { orgId: ORG } }))).paidAhead.lists.find((l: any) => l.approvalId === credits.approval.id);
    expect(list).toMatchObject({ canHold: true, mine: true });
    expect(await hold(credits.approval.id, false)).toEqual({ hold: false });
    expect(await withdrawList(credits.approval.id)).toMatchObject({ withdrawn: true });
  });

  it("is refused the live opening: its own ask, and a list or ask made outside the worksheet", async () => {
    as(WHO.ann);
    const own = await single();
    as(WHO.sam);
    expect((await refused(single())).status).toBe(403);
    expect((await refused(withdraw(own.adjustment.id))).status).toBe(403);
    expect((await refused(hold("ap-pa", false))).status).toBe(403);
    expect((await refused(withdrawList("ap-pa"))).status).toBe(403);
    const lists = (await h.opening!(ev({ query: { orgId: ORG } }))).paidAhead.lists;
    expect(lists.find((l: any) => l.approvalId === "ap-pa")).toMatchObject({ canHold: false });
  });

  it("a director is refused every one of these", async () => {
    as(WHO.ann);
    const asked = await adjust({ fundId: "f-sa" });
    state.db.hoa_board_members!.find((b) => b.hoa_member === M.sam)!.title = "director";
    as({ ...WHO.sam, office: "director" });
    expect((await books()).canAsk).toBe(false);
    for (const go of [() => adjust({ fundId: "f-sa" }), () => bring(), () => ahead(), close, share, () => withdraw(asked.adjustment.id), single]) {
      expect((await refused(go())).status).toBe(403);
    }
  });
});
