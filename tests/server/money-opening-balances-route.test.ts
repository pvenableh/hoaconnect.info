/**
 * Balances on your first day (package 5.2, docs/spec-payments-onboarding.md
 * §3, §7): an import with five balances across two funds is ONE board
 * approval the asker cannot decide; approved, each line posts as 4.11's
 * balance brought forward (fees as their own part) and aging on the posting
 * day equals the batch's total; a home Past Years already brought forward is
 * asked once; credits go as a paid-ahead batch; the preview equals the write;
 * a replay writes nothing; books rules 20 and 24 hold.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { booksRowsFrom, checkBooks } from "#core/shared/money/books-check";
import { delinquencyAging } from "#core/shared/reporting/ledger";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
const GRID_DOC = uuid(803);
vi.mock("#core/server/utils/money-pdf", async (orig) => ({ ...(await orig<any>()), renderMoneyPdf: async () => Buffer.from("%PDF-1.4 grid") }));
vi.mock("#core/server/utils/opening", async (orig) => ({ ...(await orig<any>()), storeOpeningFile: async () => ({ id: GRID_DOC }) }));
vi.mock("#core/server/utils/unit-record-writes", async (orig) => ({ ...(await orig<any>()), assertDocumentInOrg: async () => undefined }));

const U = { pat: uuid(301), sam: uuid(302) };
const M = { pat: uuid(311), sam: uuid(312) };
const F = { op: uuid(701), roof: uuid(702) };
const DOC = uuid(802);
const FILE = uuid(804);
const IMPORT = uuid(901);
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  pat: { userId: U.pat, memberId: M.pat, office: "president" } as Who,
  sam: { userId: U.sam, memberId: M.sam, office: "secretary" } as Who,
  bob: PERSONAS.owner,
};
const unit = (i: number) => uuid(2000 + i);
const owner = (i: number) => uuid(3000 + i);
const N = [1, 2, 3, 4, 5, 6];

// The file's lines (5.1's `setup_imports.balances`): five balances across two funds, and one credit.
const BALANCES = [
  { line: 2, unitNumber: "101", fundId: null, fundName: "Operating", cents: 53333, feesCents: 2500 },
  { line: 2, unitNumber: "101", fundId: F.roof, fundName: "Roof assessment", cents: 107334, feesCents: 0 },
  { line: 3, unitNumber: "102", fundId: null, fundName: "Operating", cents: 53333, feesCents: 0 },
  { line: 4, unitNumber: "103", fundId: F.roof, fundName: "Roof assessment", cents: 50000, feesCents: 0 },
  { line: 5, unitNumber: "104", fundId: null, fundName: "Operating", cents: 106666, feesCents: 0 },
  { line: 6, unitNumber: "105", fundId: null, fundName: "Operating", cents: -40000, feesCents: 0 },
];

function db(opts: { pastYears?: boolean } = {}): Db {
  const base = seed();
  const fund = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, status: "active", opening_balance: "0.00", opening_balance_date: "2027-01-01", date_created: "2026-06-01", ...extra });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, books_start_date: "2027-01-01", timezone: "America/New_York", is_demo: false } : o)),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.pat, organization: ORG, user: U.pat, first_name: "Pat", last_name: "Park", status: "active" },
      { id: M.sam, organization: ORG, user: U.sam, first_name: "Sam", last_name: "Lee", status: "active" },
      ...N.map((i) => ({ id: owner(i), organization: ORG, user: null, first_name: "Owner", last_name: `${i}`, status: "active" })),
      { id: uuid(3099), organization: ORG, user: null, first_name: "New", last_name: "Buyer", status: "active" },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(321), hoa_member: M.pat, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(322), hoa_member: M.sam, title: "secretary", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    hoa_units: N.map((i) => ({ id: unit(i), organization: ORG, unit_number: String(100 + i) })),
    hoa_member_units: [
      ...N.map((i) => ({ id: i, member_id: owner(i), unit_id: unit(i), member_type: "owner", status: "published", ...(i === 3 ? { end_date: "2027-03-14" } : {}) })),
      // 103 sold in March: the buyer is primary now, but the seller owned it on Jan 1.
      { id: 99, member_id: uuid(3099), unit_id: unit(3), member_type: "owner", status: "published", start_date: "2027-03-15", is_primary_unit: true },
    ],
    finance_funds: [fund(F.op, { name: "Operating", kind: "operating", opening_balance: "15000.00" }), fund(F.roof, { name: "Roof assessment", kind: "special_assessment", opening_balance: "0.00" })],
    books_openings: [{
      id: uuid(801), organization: ORG, state: "open", opened_at: "2026-12-10T12:00:00Z",
      statement_lines: [{ label: "Checking", mask: "1234", endingCents: 2_000_000, unclearedCents: 0, inTransitCents: 0 }],
      statement_total: "20000.00", under_review_opening: "5000.00",
      fund_lines: [{ fundId: F.op, cents: 1_500_000 }], files: [DOC], note: null,
    }],
    setup_imports: [{ id: IMPORT, organization: ORG, kind: "homes", status: "imported", file: FILE, file_name: "payhoa-units.xlsx", counts: { state: "done" }, made: { members: [] }, balances: BALANCES, date_created: "2026-12-20T10:00:00Z" }],
    opening_adjustments: opts.pastYears
      ? [{ id: uuid(851), organization: ORG, kind: "owner", fund: null, amount: "533.33", fees_amount: "0.00", member: owner(4), unit: unit(4), year: 2026, reason: "From 2026 bank statements", document: DOC, status: "posted", approval: uuid(852), posted_at: "2027-01-02T15:00:00Z", client_key: "pb7:1", past_year: uuid(853), worksheet_snapshot: { differenceCents: 53333, amountCents: 53333 } }]
      : [],
    payment_requests: opts.pastYears
      ? [{ id: uuid(854), organization: ORG, member: owner(4), unit: unit(4), fund: F.op, amount: "533.33", amount_paid: "0.00", amount_remaining: "533.33", status: "active", title: "Balance brought forward", due_date: "2027-01-02", request_type: "balance_forward", source: "opening", source_id: uuid(851), metadata: { part: "assessments" } }]
      : [],
    payment_transactions: [],
    payment_allocations: [],
    payment_expenses: [],
    fund_transfers: [],
    money_approvals: opts.pastYears ? [{ id: uuid(852), organization: ORG, kind: "opening", state: "approved", amount: 533.33, opening_adjustment: uuid(851) }] : [],
    money_approval_decisions: [],
    quickbooks_links: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const ROUTES = {
  preview: "#core/server/api/org/money/opening/balances/preview.post",
  send: "#core/server/api/org/money/opening/balances/index.post",
  get: "#core/server/api/org/money/opening/index.get",
  decide: "#core/server/api/org/money/approvals/[id]/decide.post",
};
const as = (who: Who) => (state.who = who);
const status = async (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));
const preview = (body: Record<string, unknown> = { importId: IMPORT }) => h.preview!(ev({ body: { orgId: ORG, ...body } }));
const send = (fingerprint: string, body: Record<string, unknown> = { importId: IMPORT }, clientKey = "sheet-key-0001") => h.send!(ev({ body: { orgId: ORG, clientKey, fingerprint, ...body } }));
const decide = (approvalId: string) => h.decide!(ev({ params: { id: approvalId }, body: { orgId: ORG, decision: "approve" } }));
async function approve(approvalId: string) {
  as(WHO.pat);
  await decide(approvalId);
  as(WHO.sam);
  return decide(approvalId);
}
const books = () => {
  const d = state.db;
  const read = {
    org: d.hoa_organizations!.filter((o) => o.id === ORG), funds: d.finance_funds, transactions: d.payment_transactions, allocations: d.payment_allocations, charges: d.payment_requests,
    opening: d.books_openings, openingAdjustments: d.opening_adjustments, openingApprovals: d.money_approvals, people: d.hoa_members,
    openingLinks: d.hoa_member_units, setupImports: d.setup_imports, invitations: [],
  } as Record<string, any[]>;
  return checkBooks(booksRowsFrom(read), { mode: "test" }).rules.filter((r) => r.rule === 20 || r.rule === 24);
};

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  const funds = await import("#core/server/utils/funds");
  for (const [key, v] of Object.entries(funds)) vi.stubGlobal(key, v);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("fundsOnFor", async () => true);
  vi.stubGlobal("addOrgStorageUsage", async () => undefined);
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

describe("Balances on your first day from an import", () => {
  it("is for admins and the Treasurer, once the books are open", async () => {
    as(WHO.bob);
    expect(await status(preview())).toBe(403);
    as(WHO.pat);
    expect(await status(preview())).toBe(403);
    as(WHO.ann);
    state.db.books_openings![0]!.state = "draft";
    const e = await preview().catch((x) => x);
    expect([e.statusCode, e.data.reason]).toEqual([409, "books_not_open"]);
  });

  it("five balances across two funds are one approval the asker can't decide; posted, aging on the day equals the batch", async () => {
    as(WHO.ann);
    const p = await preview();
    expect(p.source).toMatchObject({ kind: "import", fileName: "payhoa-units.xlsx" });
    expect(p.plan.broughtForward.map((l: any) => [l.unitNumber, l.fundName, l.cents, l.feesCents])).toEqual([
      ["101", "Operating", 53333, 2500],
      ["101", "Roof assessment", 107334, 0],
      ["102", "Operating", 53333, 0],
      ["103", "Roof assessment", 50000, 0],
      ["104", "Operating", 106666, 0],
    ]);
    // The seller owned 103 on Jan 1: the buyer is not charged.
    expect(p.plan.broughtForward[3].memberId).toBe(owner(3));
    expect(p.summary).toBe("5 homes · $3,706.66 owed · $25.00 fees · 1 credit $400.00");
    expect(writes()).toHaveLength(0);

    const r = await send(p.fingerprint);
    expect(r.broughtForward).toMatchObject({ lines: 5, homes: 4, totalCents: 373166 });
    expect(r.paidAhead).toMatchObject({ lines: 1, homes: 1, totalCents: 40000 });
    const bf = state.db.opening_adjustments!.filter((a) => Number(a.amount) > 0);
    expect(new Set(bf.map((a) => a.approval)).size).toBe(1);
    expect(bf.every((a) => a.document === FILE && a.year === 2026 && String(a.client_key).startsWith("bal:sheet-key-0001:bf:"))).toBe(true);
    expect(bf[0]).toMatchObject({ fund: null, amount: 533.33, fees_amount: 25, reason: "Balance on Jan 1, 2027, from the association's records before HOA Connect" });
    expect(bf[0]!.worksheet_snapshot).toMatchObject({ source: "import", importId: IMPORT, line: 2, enteredCents: 53333, enteredFeesCents: 2500, amountCents: 53333, feesCents: 2500 });
    const approval = state.db.money_approvals!.find((a) => a.id === r.broughtForward.approval.id)!;
    expect(approval).toMatchObject({ kind: "opening", amount: 3731.66, lines: { batch: "brought_forward" } });
    expect(cap.notices.map((n) => n.message).join("\n")).toMatch(/Bring forward balances for 4 homes, \$3,731\.66 \(owed before Jan 1, 2027\)/);
    // Nobody but the approvers is told; no owner hears of it before the board approves.
    expect(cap.notices.every((n) => n.subject === "An opening adjustment needs your approval")).toBe(true);

    // The asker can't decide it.
    expect(await status(decide(r.broughtForward.approval.id))).toBe(403);
    // A replay writes nothing and answers the same approvals.
    fake.reset();
    const again = await send("stale-fingerprint");
    expect(again).toMatchObject({ replayed: true, broughtForward: { approval: { id: r.broughtForward.approval.id } } });
    expect(writes()).toHaveLength(0);

    await approve(r.broughtForward.approval.id);
    const charges = state.db.payment_requests!.filter((c) => c.request_type === "balance_forward");
    expect(charges.map((c) => [c.metadata?.part, c.fund, Number(c.amount)])).toEqual([
      ["assessments", F.op, 533.33],
      ["fees", F.op, 25],
      ["assessments", F.roof, 1073.34],
      ["assessments", F.op, 533.33],
      ["assessments", F.roof, 500],
      ["assessments", F.op, 1066.66],
    ]);
    expect(charges.find((c) => c.unit === unit(3))!.member).toBe(owner(3));
    const postedDay = charges[0]!.due_date;
    expect(charges.every((c) => c.due_date === postedDay)).toBe(true);
    const aging = delinquencyAging(charges as never, postedDay, (m) => ({ id: String(m), name: String(m) }));
    expect(Math.round(aging.totals.outstanding * 100)).toBe(373166);
    expect(books().map((x) => [x.rule, x.failures])).toEqual([[20, []], [24, []]]);
  });

  it("a home Past Years already brought forward is asked once: only the difference", async () => {
    state.db = db({ pastYears: true });
    as(WHO.ann);
    const p = await preview();
    const l104 = p.plan.broughtForward.find((l: any) => l.unitNumber === "104");
    expect(l104).toMatchObject({ cents: 53333, enteredCents: 106666, already: 53333, words: "$1,066.66 owed; $533.33 already brought forward from Past Years; asking for $533.33" });
    const r = await send(p.fingerprint);
    await approve(r.broughtForward.approval.id);
    expect(books().map((x) => [x.rule, x.failures])).toEqual([[20, []], [24, []]]);

    // A seeded double: the import's 104 line posted whole on top of Past Years'. Rule 24 names it.
    const line = state.db.opening_adjustments!.find((a) => a.unit === unit(4) && a.client_key?.startsWith("bal:"))!;
    Object.assign(line, { amount: 1066.66, worksheet_snapshot: { ...line.worksheet_snapshot, alreadyCents: 0, amountCents: 106666 } });
    const rule24 = books().find((x) => x.rule === 24)!;
    expect(rule24.failures.map((f) => f.message)).toEqual([expect.stringMatching(/more than the \$1,066\.66 any source entered/)]);
  });

  it("the write refuses when the plan changed since the preview, with the new preview", async () => {
    as(WHO.ann);
    const p = await preview();
    state.db.setup_imports![0]!.balances = BALANCES.slice(0, 2);
    const e = await send(p.fingerprint).catch((x) => x);
    expect([e.statusCode, e.data.reason]).toEqual([409, "plan_changed"]);
    expect(e.data.preview.plan.broughtForward).toHaveLength(2);
    expect(state.db.opening_adjustments).toEqual([]);
  });
});

describe("a pasted list", () => {
  it("reads the grid, sends it with a PDF of the list as the document, and lists problems without sending them", async () => {
    as(WHO.ann);
    const text = "Home\tFund\tOwed\tFees\tNote\n101\tRoof assessment\t$1,073.34\t\tsecond half\n102\t\t533.33\t60\tQ4\n999\t\t10\n";
    const p = await preview({ text });
    expect(p.plan.problems).toEqual([{ line: 4, words: "No home 999." }]);
    const r = await send(p.fingerprint, { text }, "sheet-key-grid");
    expect(r.broughtForward).toMatchObject({ lines: 2, totalCents: 107334 + 53333 + 6000 });
    expect(r.paidAhead).toBeNull();
    const made = state.db.opening_adjustments!;
    expect(made.every((a) => a.document === GRID_DOC)).toBe(true);
    expect(made[1]).toMatchObject({ reason: "Balance on Jan 1, 2027, from the association's records before HOA Connect: Q4", fees_amount: 60 });
  });
});
