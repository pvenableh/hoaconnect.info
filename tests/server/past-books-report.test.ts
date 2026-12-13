/**
 * Past Years: the year summary, the old records and the files
 * (docs/spec-past-books.md §7, §8, §11, §13, PB.6). The books start on
 * 2026-01-01; "old" is an account kept from one 2025 statement; 36 homes.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const KEEPER = { userId: uuid(306), memberId: uuid(316), grants: { bookkeeper: true } } as Who;
const HOMES = Array.from({ length: 36 }, (_, i) => i + 1);

const txn = (id: string, date: string, amount: number) => ({
  id, organization: ORG, account: "old", source: "upload", external_id: `upload:${id}`, date, amount, name: `ZELLE ${id}`, merchant: null,
  pending: false, removed_at: null, match_kind: "none", unit: null, vendor: null,
});
const owner = (id: string, rowId: string, unit: number, amount: number) => ({
  id, organization: ORG, row: rowId, position: 0, amount, kind: "owner_payment", unit: `u${unit}`, fund: null, category: "dues", for_months: null,
  confirmed_by: PERSONAS.admin.userId,
});

/** Home 5 paid nothing; home 2 is short a $480 deposit still unlabelled; home 3 is short $100; home 4 paid $50 more. */
function db(): Db {
  const base = seed();
  const paid = HOMES.filter((n) => n !== 5).map((n) => ({ n, amount: n === 4 ? 4850 : 4800 }));
  const rows = [...paid.map((p) => txn(`r${p.n}`, "2025-03-01", p.amount)), txn("free", "2025-04-02", 480), txn("lawn", "2025-05-01", -900)];
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, name: "Acme", is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, books_start_date: "2026-01-01", fiscal_year_start_month: 1 } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === (PERSONAS.admin.memberId as string) ? { ...m, role: ROLE.admin } : m)),
      { id: KEEPER.memberId, organization: ORG, user: KEEPER.userId, first_name: "Kay", last_name: "Books", status: "active", role: ROLE.pm, manager_permissions: { bookkeeper: true } },
    ],
    hoa_units: HOMES.map((n) => ({ id: `u${n}`, organization: ORG, unit_number: String(n) })),
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating", status: "active" }],
    bank_accounts: [{ id: "old", organization: ORG, connection: null, external_id: "manual:x", name: "Old checking", mask: "1111", status: "statements", fund: "f-op" }],
    bank_transactions: rows,
    bank_statement_imports: [
      { id: "imp", organization: ORG, account: "old", state: "imported", period_start: "2025-01-01", period_end: "2025-12-31", opening_balance: 1000, closing_balance: 1000 + total },
    ],
    bank_row_lines: [
      ...paid.map((p) => owner(`l${p.n}`, `r${p.n}`, p.n, p.amount)),
      { id: "lw", organization: ORG, row: "lawn", position: 0, amount: -900, kind: "expense", category: "landscaping", fund: "f-op", confirmed_by: PERSONAS.admin.userId },
    ],
    past_years: [{ id: "py", organization: ORG, year: 2025, scope_key: `${ORG}:2025`, source: "statements", state: "working" }],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};
const ev = (o: { query?: any; body?: any; params?: any }) => ({ __query: o.query, __body: o.body, __params: o.params }) as any;
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason }));

const params = { year: "2025" };
const summary = () => h.summary!(ev({ params, query: { orgId: ORG } }));
const save = (oldRecords: unknown, year = "2025") => h.put!(ev({ params: { year }, body: { orgId: ORG, oldRecords } }));
const file = (kind: "csv" | "pdf", part?: string) => h[kind]!(ev({ params, query: { orgId: ORG, part } }));
/** The treasurer's spreadsheet: $4,800 a home, $5,280 for home 2, $4,900 for home 3. */
const SHEET = ["Home,Total", ...HOMES.map((n) => `${n},${n === 2 ? 5280 : n === 3 ? 4900 : 4800}`)].join("\n");

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  const at = "#core/server/api/org/past-books/years/[year]";
  h.summary = (await import(/* @vite-ignore */ `${at}/summary.get`)).default;
  h.put = (await import(/* @vite-ignore */ `${at}/index.put`)).default;
  h.csv = (await import(/* @vite-ignore */ `${at}/summary.csv.get`)).default;
  h.pdf = (await import(/* @vite-ignore */ `${at}/summary.pdf.get`)).default;
  h.lines = (await import("#core/server/api/org/past-books/rows/[id]/lines.put")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
  vi.stubGlobal("setHeader", vi.fn());
});
afterEach(() => vi.useRealTimers());

describe("the summary", () => {
  it("closes at the statement's closing balance, and every total has its rows", async () => {
    const s = await summary();
    expect(s.closingCents).toBe(Math.round(state.db.bank_statement_imports![0]!.closing_balance * 100));
    expect(s.accounts[0].months.find((m: any) => m.month === "2025-03").proof).toBe("adds_up");
    for (const f of [s.totalIn, s.totalOut, ...s.in, ...s.out, ...s.notLabelled, ...s.grid.map((g: any) => g.total)]) {
      expect(f.rows.reduce((t: number, r: any) => t + r.cents, 0)).toBe(f.cents);
      for (const r of f.rows) expect(s.rows[r.id]).toBeDefined();
    }
    expect(s.compare).toBeNull();
  });
});

describe("the old records", () => {
  it("36 homes pasted show the 4 that differ with reasons, and change no label or figure", async () => {
    const before = await summary();
    const snapshot = JSON.stringify([state.db.bank_transactions, state.db.bank_row_lines, state.db.payment_names ?? []]);
    expect(await save({ text: SHEET, covers: [2025] })).toMatchObject({ year: 2025, homes: 36, unmatched: [] });
    expect(JSON.stringify([state.db.bank_transactions, state.db.bank_row_lines, state.db.payment_names ?? []])).toBe(snapshot);

    const after = await summary();
    const { compare, rows: _r1, closed: _c1, ...figures } = after;
    const { compare: _none, rows: _r2, closed: _c2, ...had } = before;
    expect(figures).toEqual(had);
    expect(compare).toMatchObject({ agree: 32, differ: 4, storedOn: 2025 });
    expect(compare.homes.filter((x: any) => x.reason !== "agrees").map((x: any) => [x.label, x.reason])).toEqual([
      ["Unit 2", "elsewhere"], ["Unit 3", "not_shown"], ["Unit 4", "not_in_old"], ["Unit 5", "no_deposits"],
    ]);
  });

  it("relabelling moves a difference", async () => {
    await save({ text: SHEET, covers: [2025] });
    await h.lines!(ev({ params: { id: "free" }, body: { orgId: ORG, lines: [{ amount: 480, kind: "owner_payment", unit: "u2" }] } }));
    const { compare } = await summary();
    expect(compare).toMatchObject({ agree: 33, differ: 3 });
    expect(compare.homes.find((x: any) => x.label === "Unit 2")).toMatchObject({ reason: "agrees", differenceCents: 0 });
  });

  it("refuses a covered year with no worksheet, a year that is not the latest, bad lines, and the bookkeeper", async () => {
    expect(await refused(save({ text: SHEET, covers: [2024, 2025] }))).toEqual({ status: 409, reason: "no_worksheet" });
    expect(await refused(save({ text: SHEET, covers: [2025, 2026] }))).toEqual({ status: 400, reason: "bad_covers" });
    expect(await refused(save({ text: "1,abc", covers: [2025] }))).toEqual({ status: 422, reason: "bad_records" });
    expect(await refused(save({ text: "Lot 99,1", covers: [2025] }))).toEqual({ status: 422, reason: "no_match" });
    state.who = KEEPER;
    expect((await refused(save({ text: SHEET, covers: [2025] }))).status).toBe(403);
    expect((await summary()).canEditRecords).toBe(false);
    expect(state.db.past_years![0]!.old_records).toBeUndefined();
  });

  it("can be taken off, and a closed year takes none", async () => {
    await save({ text: SHEET, covers: [2025] });
    await save(null);
    expect((await summary()).compare).toBeNull();
    state.db.past_years![0]!.state = "closed";
    expect(await refused(save({ text: SHEET, covers: [2025] }))).toEqual({ status: 409, reason: "year_closed" });
  });
});

describe("the files", () => {
  it("the CSV has every labelled line, and the comparison its own file", async () => {
    state.db.bank_transactions![0]!.name = "=HYPERLINK(1)";
    expect(await refused(file("csv", "compared"))).toEqual({ status: 404, reason: "no_old_records" });
    const lines = (await file("csv")) as string;
    expect(lines.trim().split("\r\n")).toHaveLength(1 + 36);
    expect(lines).toContain("'=HYPERLINK(1)");
    expect(lines).toContain("-900.00,-900.00,expense");
    await save({ text: SHEET, covers: [2025] });
    expect((await file("csv", "compared")) as string).toContain("Unit 5,4800.00,0.00,-4800.00,No deposits labelled to this home");
  });

  it("the bookkeeper's pack carries past-<year>.csv, and -compared.csv once old records are pasted", async () => {
    const { pastPackFiles } = await import("#core/server/utils/bookkeeper-pack");
    const pack = { orgId: ORG, month: "2026-01", lead: false, read: { pastYears: [{ id: "py", year: 2025 }] } };
    state.who = KEEPER;
    let files = await pastPackFiles(ev({}), pack);
    expect(files.map((f) => f.name)).toEqual(["past-2025.csv"]);
    expect(files[0]!.text).toBe(await file("csv"));
    state.who = PERSONAS.admin;
    await save({ text: SHEET, covers: [2025] });
    state.who = KEEPER;
    files = await pastPackFiles(ev({}), pack);
    expect(files.map((f) => f.name)).toEqual(["past-2025.csv", "past-2025-compared.csv"]);
    expect(files[1]!.text).toBe(await file("csv", "compared"));
    expect(await pastPackFiles(ev({}), { ...pack, read: { pastYears: [] } })).toEqual([]);
  });

  it("the PDF is drawn with the comparison", async () => {
    await save({ text: SHEET, covers: [2025] });
    const pdf = (await file("pdf")) as Buffer;
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    const { summaryDoc } = await import("#core/server/utils/past-report-files");
    expect(summaryDoc(await summary()).notes).toContain("Compared with the treasurer's records: 32 agree, 4 differ.");
  });
});
