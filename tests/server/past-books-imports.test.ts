/**
 * Past Years: statement uploads (docs/spec-past-books.md §2, §13, PB.2).
 *
 * The community's books start on 2026-01-01. "chk" is linked to the bank and
 * its feed starts on 2025-11-03; "old" is an account kept from statements.
 * The fixtures are a year (2025) of one account, 148 rows, opening
 * $43,210.99 and closing $237,868.22 (tests/fixtures/statements).
 */
import { readFileSync } from "node:fs";
import { storedStatementLines } from "#core/shared/money/opening";
import { resolve } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const file = (name: string) => readFileSync(resolve(__dirname, "../fixtures/statements", name), "utf8");
const SIGNED = { date: "Date", dateFormat: "MM/DD/YYYY", description: "Description", amount: "Amount", balance: "Balance" };
const SPLIT = { date: "Posting Date", dateFormat: "YYYY-MM-DD", description: "Memo", debit: "Debit", credit: "Credit", balance: "Running Balance" };

const KEEPER = { userId: uuid(306), memberId: uuid(316), grants: { bookkeeper: true } } as Who;
const WHO = { admin: PERSONAS.admin, treasurer: PERSONAS.board, owner: PERSONAS.owner, keeper: KEEPER };

function db(): Db {
  const base = seed();
  const plaid = (id: string, date: string, amount: string) => ({
    id, organization: ORG, account: "chk", external_id: `plaid-${id}`, source: "plaid", date, amount, name: id, pending: false, removed_at: null, match_kind: "none",
    date_created: `2026-01-02T00:00:0${id.slice(-1)}Z`,
  });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, books_start_date: "2026-01-01" } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: KEEPER.memberId, organization: ORG, user: KEEPER.userId, first_name: "Kay", last_name: "Books", status: "active", role: ROLE.pm, manager_permissions: { bookkeeper: true } },
    ],
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating", status: "active" }],
    bank_accounts: [
      { id: "chk", organization: ORG, connection: "c1", external_id: "plaid-acct", name: "Operating checking", mask: "6789", status: "active" },
      { id: "old", organization: ORG, connection: null, external_id: "manual:x", name: "Old savings", mask: "1111", status: "statements" },
    ],
    bank_transactions: [plaid("p1", "2025-11-03", "-500.00"), plaid("p2", "2025-11-20", "700.00"), plaid("p3", "2026-01-05", "100.00")],
    bank_statement_imports: [],
    bank_row_lines: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};

type Form = Record<string, unknown>;
const parts = (form: Form) =>
  Object.entries(form).map(([name, v]) =>
    name === "file"
      ? { name, filename: String(form.filename ?? "statement.csv"), data: Buffer.from(String(v)) }
      : { name, data: Buffer.from(typeof v === "string" ? v : JSON.stringify(v)) });
const ev = (o: { parts?: Form; query?: any; body?: any; params?: any }) => ({ __parts: o.parts ? parts(o.parts) : undefined, __query: o.query, __body: o.body, __params: o.params }) as any;
const preview = (form: Form) => h.preview!(ev({ parts: { orgId: ORG, ...form } }));
const importIt = (form: Form) => h.import!(ev({ parts: { orgId: ORG, clientKey: crypto.randomUUID(), ...form } }));
const removeIt = (id: string, body: any = {}) => h.remove!(ev({ params: { id }, query: { orgId: ORG }, body }));
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, data: e.data, message: e.statusMessage }));
const uploaded = () => state.db.bank_transactions!.filter((r) => r.source === "upload");

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__parts);
  vi.stubGlobal("ensureOrgStorage", async () => ({ rootId: "root", map: { "records/financial-reports": "folder-reports" } }));
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("removeItemChunks", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async (_o: string, n: number) => { storage.bytes += n; });
  h.preview = (await import("#core/server/api/org/past-books/imports/preview.post")).default;
  h.import = (await import("#core/server/api/org/past-books/imports/index.post")).default;
  h.remove = (await import("#core/server/api/org/past-books/imports/[id].delete")).default;
  h.account = (await import("#core/server/api/org/past-books/accounts.post")).default;
  h.accounts = (await import("#core/server/api/org/past-books/accounts.get")).default;
  h.csv = (await import("#core/server/api/org/past-books/accounts/[id]/rows.csv.get")).default;
  h.removeAccount = (await import("#core/server/api/org/past-books/accounts/[id].delete")).default;
  h.sameAs = (await import("#core/server/api/org/past-books/accounts/[id]/same-as.post")).default;
});

const storage = { bytes: 0 };

beforeEach(() => {
  storage.bytes = 0;
  state.db = db();
  state.who = WHO.admin;
  fake.reset();
});

describe("a year of statements imports and adds up", () => {
  it("CSV with a signed amount: previews, then writes 148 uploaded rows", async () => {
    const p = await preview({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED });
    expect(p).toMatchObject({ state: "ready", format: "csv", rowCount: 148, create: 148, alreadyHere: 0, opening: 43210.99, closing: 237868.22, proof: { addsUp: true, gap: 0, jump: null } });
    expect(state.db.bank_transactions).toHaveLength(3);

    const res = await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED });
    expect(res).toMatchObject({ written: 148, already: false, import: { state: "imported", rowCount: 148, addsUp: true, gap: 0, periodStart: "2025-01-01", periodEnd: "2025-12-28" } });
    const rows = uploaded();
    expect(rows).toHaveLength(148);
    expect(rows.every((r) => r.statement_import === res.import.id && r.external_id.startsWith(`upload:${res.import.id}:`) && r.match_kind === "none" && r.pending === false)).toBe(true);
    expect(rows.reduce((s, r) => s + Math.round(r.amount * 100), 0)).toBe(23786822 - 4321099);
    const imp = state.db.bank_statement_imports![0]!;
    expect(imp).toMatchObject({ organization: ORG, account: "old", client_key: expect.stringMatching(new RegExp(`^${ORG}:`)), column_map: SIGNED, user_created: ID.userAdmin });
  });

  it("CSV with debit and credit columns", async () => {
    const res = await importIt({ accountId: "old", file: file("year-debit-credit.csv"), columnMap: SPLIT });
    expect(res).toMatchObject({ written: 148, import: { opening: 43210.99, closing: 237868.22, addsUp: true } });
  });

  it("OFX: rows keyed by FITID; a mask that differs is a warning", async () => {
    const res = await importIt({ accountId: "old", file: file("year.ofx") });
    expect(res.written).toBe(148);
    expect(uploaded().every((r) => /^ofx:old:2025\d{5}$/.test(r.external_id))).toBe(true);
    expect(JSON.stringify(state.db)).not.toContain("123456789");
    expect((await preview({ accountId: "old", file: file("year.ofx") })).warnings).toEqual(["mask_differs"]);
  });

  it("remembers the column map: the next CSV on the account needs none", async () => {
    expect(await preview({ accountId: "old", file: file("year-signed.csv") })).toMatchObject({ state: "needs_map", headers: ["Date", "Description", "Amount", "Balance"] });
    await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED });
    expect((await preview({ accountId: "old", file: file("year-signed.csv") })).columnMap).toEqual(SIGNED);
  });
});

describe("a Chase download (docs/spec-bank-history-import.md §2)", () => {
  // Rows of 2025, before the start on 2026-01-01. "old" ends 1111, the reserve 3333.
  const chase = (form: Form = {}) => ({ accountId: "old", file: file("Chase3333_Activity.csv"), filename: "Chase3333_Activity.csv", ...form });
  beforeEach(() => {
    state.db.bank_accounts!.find((a) => a.id === "old")!.mask = "3333";
  });

  it("needs no column question and says which bank", async () => {
    expect(await preview(chase())).toMatchObject({ state: "ready", bank: "Chase", create: 24, warnings: [], columnMap: { date: "Posting Date", check: "Check or Slip #", bankType: "Type" } });
    expect((await preview(chase({ columnMap: { date: "Posting Date", dateFormat: "MM/DD/YYYY", description: "Description", amount: "Amount", balance: "Balance" } }))).bank).toBeNull();
  });

  it("the QBO of the same account finds every row already here", async () => {
    await importIt(chase());
    expect(await preview({ accountId: "old", file: file("Chase3333_Activity.qbo"), filename: "Chase3333_Activity.qbo" })).toMatchObject({ state: "ready", create: 0, alreadyHere: 24, warnings: [] });
  });

  it("warns when the file's name ends in other digits than the account", async () => {
    expect((await preview(chase({ filename: "Chase9999_Activity.csv" }))).warnings).toEqual(["mask_differs"]);
  });
});

describe("rows left out, and years that take no more (docs/spec-bank-history-import.md §3)", () => {
  const form = (extra: Form = {}) => ({ accountId: "old", file: file("Chase1111_Activity.csv"), filename: "Chase1111_Activity.csv", ...extra });

  it("proves with nothing typed: 2 pending rows and 8 stray days left out and said so", async () => {
    const p = await preview(form());
    expect(p).toMatchObject({ state: "ready", create: 184, leftOut: { pending: 2, earlier: 8, later: 0 }, stray: 8, earlierFrom: "2025-01-01", periodStart: "2025-01-01", proof: { addsUp: true } });
    const res = await importIt(form());
    expect(res).toMatchObject({ written: 184, import: { periodStart: "2025-01-01", opening: p.opening, closing: p.closing } });
    expect(uploaded().every((r) => r.date >= "2025-01-01")).toBe(true);
  });

  it("keeps the earlier rows when asked", async () => {
    expect(await preview(form({ keepEarlier: "1" }))).toMatchObject({ state: "ready", create: 192, leftOut: { earlier: 0 }, stray: 8, periodStart: "2024-12-30" });
  });

  it("an account that already holds earlier rows keeps them all", async () => {
    state.db.bank_transactions!.push({ id: "was", organization: ORG, account: "old", source: "upload", date: "2024-11-01", amount: 1, pending: false, removed_at: null });
    expect(await preview(form())).toMatchObject({ stray: 0, create: 192 });
  });

  it("late rows: refused until asked to upload only the earlier ones", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.books_start_date = "2025-07-01";
    const p = await preview(form());
    expect(p.state).toBe("after_start");
    expect(p.afterStart.length).toBeLessThan(p.rowCount);
    expect((await refused(importIt(form()))).reason).toBe("after_start");
    const cut = await preview(form({ onlyBeforeStart: "1" }));
    expect(cut).toMatchObject({ state: "ready", leftOut: { later: p.afterStart.length }, laterFrom: "2025-07-01", periodEnd: "2025-06-30", proof: { addsUp: true } });
    expect((await importIt(form({ onlyBeforeStart: "1" }))).written).toBe(cut.create);
  });

  it("every row late stays refused", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.books_start_date = "2024-01-01";
    const p = await preview(form({ onlyBeforeStart: "1" }));
    expect([p.state, p.afterStart.length]).toEqual(["after_start", p.rowCount]);
  });

  it("a closed year and another source each refuse, and say why; typed months do not", async () => {
    state.db.past_years = [{ id: "y", organization: ORG, year: 2025, state: "closed", source: "statements" }];
    expect(await preview(form())).toMatchObject({ state: "year_refused", years: [{ year: 2025, reason: "closed" }] });
    expect(await refused(importIt(form()))).toMatchObject({ status: 409, reason: "year_refused", message: "2025 is closed, so nothing can be added to it. An admin can reopen it from Past Years." });
    expect(uploaded()).toHaveLength(0);
    state.db.past_years = [];
    state.db.month_totals = [{ id: "t", organization: ORG, month: "2025-03", set_aside_at: null }];
    expect(await preview(form())).toMatchObject({ state: "ready", years: [] });
    state.db.month_totals = [];
    state.db.past_years = [{ id: "y", organization: ORG, year: 2025, state: "working", source: "reference_ledger" }];
    expect((await preview(form())).years[0].reason).toBe("other_source");
  });

  it("a saved draft date is enough: the books need not be open", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.books_start_date = null;
    const line = { bankAccountId: null, label: "Operating", mask: null, endingCents: 0, unclearedCents: 0, inTransitCents: 0 };
    state.db.books_openings = [{ id: "bo", organization: ORG, state: "draft", statement_lines: storedStatementLines([line], "2026-01-01") }];
    expect(await preview(form())).toMatchObject({ state: "ready", startDate: "2026-01-01" });
  });
});

describe("the same file again adds nothing", () => {
  it("CSV: answers the import already recorded, writes no row", async () => {
    await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED });
    expect(await preview({ accountId: "old", file: file("year-debit-credit.csv"), columnMap: SPLIT })).toMatchObject({ state: "ready", create: 0, alreadyHere: 148 });
    const again = await importIt({ accountId: "old", file: file("year-debit-credit.csv"), columnMap: SPLIT });
    expect(again).toMatchObject({ written: 0, already: true });
    expect(uploaded()).toHaveLength(148);
    expect(state.db.bank_statement_imports).toHaveLength(1);
  });

  it("OFX: replays on FITID", async () => {
    await importIt({ accountId: "old", file: file("year.ofx") });
    expect(await importIt({ accountId: "old", file: file("year.ofx") })).toMatchObject({ written: 0, already: true });
    expect(uploaded()).toHaveLength(148);
  });

  it("the same clientKey answers as the first", async () => {
    const clientKey = crypto.randomUUID();
    const first = await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED, clientKey });
    const again = await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED, clientKey });
    expect(again).toMatchObject({ already: true, import: { id: first.import.id } });
    expect(uploaded()).toHaveLength(148);
  });
});

describe("refused", () => {
  const lines = file("year-signed.csv").split(/\r?\n/);
  const cut = [...lines.slice(0, 60), ...lines.slice(61)].join("\n");

  it("a file with a row removed: the gap and the jump named, nothing written", async () => {
    const p = await preview({ accountId: "old", file: cut, columnMap: SIGNED });
    expect(p.state).toBe("does_not_add_up");
    expect(p.proof.gap).not.toBe(0);
    expect(p.proof.jump).toMatchObject({ amount: p.proof.gap, text: expect.stringMatching(/^The balance jumps by \$[\d,.]+ after \w{3} \d+: a row may be missing\.$/) });
    const r = await refused(importIt({ accountId: "old", file: cut, columnMap: SIGNED }));
    expect(r).toMatchObject({ status: 422, reason: "does_not_add_up", data: { preview: { proof: { gap: p.proof.gap, jump: { text: p.proof.jump.text } } } } });
    expect(uploaded()).toHaveLength(0);
    expect(state.db.bank_statement_imports).toHaveLength(0);
  });

  it("rows on or after the start, named", async () => {
    const late = "Date,Description,Amount\n12/30/2025,A,10.00\n01/02/2026,B,5.00\n";
    const r = await refused(importIt({ accountId: "old", file: late, columnMap: { date: "Date", dateFormat: "MM/DD/YYYY", description: "Description", amount: "Amount" }, opening: "0", closing: "15" }));
    expect(r).toMatchObject({ status: 422, reason: "after_start", data: { preview: { afterStart: [{ line: 2, date: "2026-01-02" }] } } });
  });

  it("a CSV with no balance column needs the balances typed; typed, it adds up", async () => {
    const plain = "Date,Description,Amount\n03/01/2025,A,10.00\n03/02/2025,B,-4.00\n";
    const map = { date: "Date", dateFormat: "MM/DD/YYYY", description: "Description", amount: "Amount" };
    expect((await refused(importIt({ accountId: "old", file: plain, columnMap: map }))).reason).toBe("needs_balances");
    expect(await importIt({ accountId: "old", file: plain, columnMap: map, opening: "100", closing: "106" })).toMatchObject({ written: 2 });
  });

  it("no start date yet", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.books_start_date = null;
    expect((await preview({ accountId: "old", file: file("year.ofx") })).state).toBe("no_start");
  });
});

describe("a statement overlapping the feed", () => {
  // Nov–Dec 2025 on the linked account: the feed (from 2025-11-03) holds p1 and p2.
  const stmt = [
    "Date,Description,Amount,Balance",
    "10/30/2025,EARLY,25.00,1025.00",
    "11/03/2025,p1,-500.00,525.00",
    "11/10/2025,MISSING FROM FEED,40.00,565.00",
    "11/20/2025,p2,700.00,1265.00",
    "12/01/2025,ALSO MISSING,10.00,1275.00",
  ].join("\n");

  it("writes only the rows the feed lacks that a person ticked", async () => {
    const p = await preview({ accountId: "chk", file: stmt, columnMap: SIGNED });
    expect(p).toMatchObject({ create: 1, alreadyHere: 2, feedFrom: "2025-11-03", state: "does_not_add_up", notOnStatement: [] });
    expect(p.notInFeed.map((r: any) => r.line)).toEqual([3, 5]);
    // Ticking both: the statement adds up over the feed's rows.
    const ok = await preview({ accountId: "chk", file: stmt, columnMap: SIGNED, includeNotInFeed: [3, 5] });
    expect(ok).toMatchObject({ state: "ready", toWrite: 3, proof: { addsUp: true } });
    // Ticking one: refused, nothing written.
    expect((await refused(importIt({ accountId: "chk", file: stmt, columnMap: SIGNED, includeNotInFeed: [3] }))).reason).toBe("does_not_add_up");
    const res = await importIt({ accountId: "chk", file: stmt, columnMap: SIGNED, includeNotInFeed: [3, 5] });
    expect(res).toMatchObject({ written: 3, import: { alreadyHere: 2 } });
    expect(uploaded().map((r) => r.name).sort()).toEqual(["ALSO MISSING", "EARLY", "MISSING FROM FEED"]);
  });

  it("names feed rows in the period the statement does not hold", async () => {
    const short = stmt.split("\n").filter((l) => !l.startsWith("11/20")).join("\n");
    const p = await preview({ accountId: "chk", file: short, columnMap: SIGNED });
    expect(p.notOnStatement.map((r: any) => r.id)).toEqual(["p2"]);
  });
});

describe("removing an import", () => {
  it("deletes its rows and marks it removed, but not while a row is labelled", async () => {
    const { import: imp } = await importIt({ accountId: "old", file: file("year.ofx") });
    const first = uploaded()[0]!;
    state.db.bank_row_lines!.push({ id: "l1", organization: ORG, row: first.id, amount: first.amount });
    const r = await refused(removeIt(imp.id));
    expect(r).toMatchObject({ status: 409, reason: "import_in_use", data: { rows: [{ id: first.id }] } });
    state.db.bank_row_lines = [];
    // A home with no lines is not a label on an uploaded row (cleared before F5).
    first.unit = "u1";
    expect(await removeIt(imp.id, { reason: "Wrong account" })).toMatchObject({ removed: 148, import: { state: "removed" } });
    expect(uploaded()).toHaveLength(0);
    expect(state.db.bank_statement_imports![0]).toMatchObject({ state: "removed", removed_reason: "Wrong account" });
    expect(await removeIt(imp.id)).toMatchObject({ already: true });
    // The same file can come back in.
    expect((await importIt({ accountId: "old", file: file("year.ofx") })).written).toBe(148);
  });
});

describe("removing a labelled statement, and an empty account (docs/spec-bank-history-import.md F5, F17)", () => {
  const label = (rowId: string, id = "l1") => state.db.bank_row_lines!.push({ id, organization: ORG, row: rowId, amount: 1 });

  it("takes the labels off when asked, and needs the right to label", async () => {
    const { import: imp } = await importIt({ accountId: "old", file: file("year.ofx") });
    const first = uploaded()[0]!;
    first.unit = "u1";
    label(first.id);
    expect((await refused(removeIt(imp.id))).data).toMatchObject({ labelled: 1, matched: 0 });
    state.who = WHO.treasurer;
    expect(await removeIt(imp.id, { clearLabels: true })).toMatchObject({ removed: 148 });
    expect(state.db.bank_row_lines).toHaveLength(0);
    expect(uploaded()).toHaveLength(0);
  });

  it("refuses a labelled row in a closed year, and a matched row", async () => {
    const { import: imp } = await importIt({ accountId: "old", file: file("year.ofx") });
    label(uploaded()[0]!.id);
    state.db.past_years = [{ id: "y", organization: ORG, year: 2025, state: "closed", source: "statements" }];
    expect(await refused(removeIt(imp.id, { clearLabels: true }))).toMatchObject({ status: 409, reason: "year_closed" });
    state.db.past_years = [];
    uploaded()[1]!.match_kind = "deposit";
    expect(await refused(removeIt(imp.id, { clearLabels: true }))).toMatchObject({ reason: "import_in_use" });
    expect(state.db.bank_row_lines).toHaveLength(1);
  });

  const removeAccount = (id: string) => h.removeAccount!(ev({ params: { id }, query: { orgId: ORG } }));

  it("removes an empty statements account and the files its removed statements left", async () => {
    expect((await refused(removeAccount("chk"))).reason).toBe("account_linked");
    const { import: imp } = await importIt({ accountId: "old", file: file("year.ofx") });
    expect((await refused(removeAccount("old"))).reason).toBe("account_in_use");
    await removeIt(imp.id);
    // As the first trial left it: a removed import whose unpublished report was only withdrawn.
    state.db.directus_files!.push({ id: "old-file", filesize: 10, description: "record-financial-report" });
    state.db.hoa_financial_reports!.push({ id: "old-report", organization: ORG, status: "withdrawn", source: "bank", audience: "board", published_at: null, file: "old-file" });
    state.db.bank_statement_imports![0]!.report = "old-report";
    expect(await removeAccount("old")).toEqual({ deleted: true });
    expect(state.db.bank_accounts!.map((a) => a.id)).toEqual(["chk"]);
    expect(state.db.hoa_financial_reports).toHaveLength(0);
    expect(state.db.directus_files!.some((f) => f.id === "old-file")).toBe(false);
  });
});

describe("what the bank said", () => {
  it("is kept on each row's note", async () => {
    state.db.bank_accounts!.find((a) => a.id === "old")!.mask = "1111";
    await importIt({ accountId: "old", file: file("Chase1111_Activity.csv"), filename: "Chase1111_Activity.csv" });
    const notes = uploaded().map((r) => r.note);
    expect(notes).toContain("Slip 1041 · Check deposit");
    expect(notes).toContain("Zelle");
  });
});

describe("unlinked accounts", () => {
  it("adds a statements account with a manual id, never shown to owners", async () => {
    const { account } = await h.account!(ev({ body: { orgId: ORG, name: "Old operating", mask: "4455", fund: "f-op" } }));
    expect(account).toMatchObject({ connection: null, status: "statements", owner_visible: false, receives_payments: false, fund: "f-op" });
    const row = state.db.bank_accounts!.find((a) => a.id === account.id)!;
    expect(row.external_id).toMatch(/^manual:[0-9a-f-]{36}$/);
    expect((await refused(h.account!(ev({ body: { orgId: ORG, name: "X", mask: "12" } })))).reason).toBe("bad_mask");
    expect((await refused(h.account!(ev({ body: { orgId: ORG, name: "X", fund: "nope" } })))).reason).toBe("bad_fund");
  });
});

describe("who", () => {
  it("the Treasurer uploads; a bookkeeper and an owner cannot", async () => {
    state.who = WHO.treasurer;
    expect((await preview({ accountId: "old", file: file("year.ofx") })).state).toBe("ready");
    state.who = WHO.keeper;
    expect((await refused(preview({ accountId: "old", file: file("year.ofx") }))).status).toBe(403);
    state.who = WHO.owner;
    expect((await refused(importIt({ accountId: "old", file: file("year.ofx") }))).status).toBe(403);
    expect((await refused(h.account!(ev({ body: { orgId: ORG, name: "X" } })))).status).toBe(403);
    expect(uploaded()).toHaveLength(0);
  });

  it("the Secretary uploads and adds an account; a director cannot (PB.9c)", async () => {
    const seat = (office: string) => {
      state.db.hoa_board_members![0]!.title = office;
      state.who = { ...PERSONAS.board, office };
    };
    seat("director");
    expect((await refused(preview({ accountId: "old", file: file("year.ofx") }))).status).toBe(403);
    expect((await refused(importIt({ accountId: "old", file: file("year.ofx") }))).status).toBe(403);
    expect((await refused(h.account!(ev({ body: { orgId: ORG, name: "X" } })))).status).toBe(403);
    expect(uploaded()).toHaveLength(0);
    seat("secretary");
    expect((await preview({ accountId: "old", file: file("year.ofx") })).state).toBe("ready");
    await importIt({ accountId: "old", file: file("year.ofx") });
    expect(uploaded().length).toBeGreaterThan(0);
    await h.account!(ev({ body: { orgId: ORG, name: "Statements savings" } }));
    expect(state.db.bank_accounts!.map((a) => a.name)).toContain("Statements savings");
  });

  it("the demo community is read only", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.is_demo = true;
    expect((await refused(importIt({ accountId: "old", file: file("year.ofx") }))).reason).toBe("demo_read_only");
  });
});

describe("the statement is filed under Financial reports (§2.6)", () => {
  it("keeps the CSV, names it in a board draft, and puts both on the import", async () => {
    const res = await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED });
    const [stored] = state.db.directus_files!.slice(-1);
    expect(stored).toMatchObject({
      description: "record-financial-report", folder: "folder-reports", type: "text/csv", filename_download: "statement.csv", uploaded_by: ID.userAdmin,
    });
    const report = state.db.hoa_financial_reports!.slice(-1)[0]!;
    expect(report).toMatchObject({
      organization: ORG, report_type: "bank_statement", audience: "board", status: "draft", source: "bank", file: stored.id,
      title: "Old savings ••1111 · Jan – Dec 2025", period_start: "2025-01-01", period_end: "2025-12-28", fiscal_year: 2025, user_created: ID.userAdmin,
    });
    expect(state.db.bank_statement_imports![0]).toMatchObject({ state: "imported", file: stored.id, report: report.id });
    expect(res.import).toMatchObject({ file: stored.id, report: report.id });
    expect(storage.bytes).toBe(Buffer.byteLength(file("year-signed.csv")));
  });

  it("an OFX statement is kept as one", async () => {
    await h.import!(ev({ parts: { orgId: ORG, clientKey: crypto.randomUUID(), accountId: "old", file: file("year.ofx") } }));
    expect(state.db.directus_files!.slice(-1)[0]).toMatchObject({ type: "application/x-ofx", description: "record-financial-report" });
  });

  it("the same file again, or the same key, files nothing more; removing a draft deletes its report and file", async () => {
    const clientKey = crypto.randomUUID();
    const first = await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED, clientKey });
    await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED, clientKey });
    await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED });
    expect(state.db.hoa_financial_reports).toHaveLength(1);
    await removeIt(first.import.id);
    expect(state.db.hoa_financial_reports).toHaveLength(0);
    expect((state.db.directus_files ?? []).filter((f) => f.description === "record-financial-report")).toHaveLength(0);
    expect(storage.bytes).toBe(0);
    expect(state.db.bank_statement_imports![0]).toMatchObject({ state: "removed", file: null, report: null });
  });

  it("a report that was published is withdrawn and kept", async () => {
    const res = await importIt({ accountId: "old", file: file("year.ofx") });
    Object.assign(state.db.hoa_financial_reports![0]!, { status: "published", published_at: "2026-02-01" });
    await removeIt(res.import.id);
    expect(state.db.hoa_financial_reports![0]!.status).toBe("withdrawn");
    expect(state.db.directus_files!.some((f) => f.description === "record-financial-report")).toBe(true);
  });

  it("a refused statement leaves no file", async () => {
    const lines = file("year-signed.csv").trim().split("\n");
    lines.splice(20, 1);
    expect(await refused(importIt({ accountId: "old", file: lines.join("\n"), columnMap: SIGNED }))).toMatchObject({ reason: "does_not_add_up" });
    expect(state.db.hoa_financial_reports ?? []).toHaveLength(0);
    expect(storage.bytes).toBe(0);
  });

  it("a report that cannot be written takes the file back out and leaves a draft a retry finishes", async () => {
    const clientKey = crypto.randomUUID();
    (state as any).fail = { failCreate: "hoa_financial_reports" };
    await expect(importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED, clientKey })).rejects.toThrow();
    delete (state as any).fail;
    expect(storage.bytes).toBe(0);
    expect(state.db.bank_statement_imports![0]!.state).toBe("draft");
    const res = await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED, clientKey });
    expect(res).toMatchObject({ written: 0, import: { state: "imported", rowCount: 148 } });
    expect(state.db.hoa_financial_reports).toHaveLength(1);
    expect(uploaded()).toHaveLength(148);
  });
});

describe("GET accounts: what Setup › Bank and the upload sheet read", () => {
  const list = () => h.accounts!(ev({ query: { orgId: ORG } }));

  it("answers linked and statements accounts with their imports, and the start", async () => {
    await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED });
    state.db.bank_accounts!.push({ id: "gone", organization: ORG, connection: "c1", name: "Hidden", status: "hidden" });
    const res = await list();
    expect(res).toMatchObject({ canUpload: true, startDate: "2026-01-01" });
    expect(res.accounts.map((a: any) => [a.id, a.linked, a.statements, a.imports.length])).toEqual(expect.arrayContaining([["chk", true, false, 0], ["old", false, true, 1]]));
    expect(res.accounts).toHaveLength(2);
    expect(res.accounts.find((a: any) => a.id === "old").imports[0]).toMatchObject({ rowCount: 148, file: expect.any(String) });
  });

  it("the bookkeeper reads and cannot upload; an owner is refused", async () => {
    state.who = WHO.keeper;
    expect((await list()).canUpload).toBe(false);
    state.who = WHO.owner;
    expect(await refused(list())).toMatchObject({ status: 403 });
  });
});

describe("Download as CSV", () => {
  const download = (accountId: string, query: Record<string, unknown>) => h.csv!(ev({ params: { id: accountId }, query: { orgId: ORG, ...query } }));
  const lines = (csv: string) => csv.split("\n").slice(1);
  const row = (id: string, account: string, date: string, extra: Record<string, unknown> = {}) => ({
    id, organization: ORG, account, date, amount: "-12.50", name: id, source: "upload", pending: false, removed_at: null, ...extra,
  });

  it("a hidden account's year still downloads, as the year view shows its rows", async () => {
    state.db.bank_accounts!.push({ id: "gone", organization: ORG, connection: "c1", name: "Hidden", status: "hidden" });
    state.db.bank_transactions!.push(row("OLD FEE", "gone", "2025-03-04"));
    expect(lines(await download("gone", { year: 2025 }))[0]).toContain("OLD FEE");
  });

  it("gives one statement and one year the account's stored rows", async () => {
    const res = await importIt({ accountId: "old", file: file("year-signed.csv"), columnMap: SIGNED });
    const whole = await download("old", { statement: res.import.id });
    expect(whole.split("\n")[0]).toBe("Date,Description,Amount");
    expect(lines(whole)).toHaveLength(148);
    expect(lines(whole)[0]).toMatch(/^01\/\d\d\/2025,/);
    expect(await download("old", { year: "2025" })).toBe(whole);
    expect(lines(await download("old", { year: "2024" }))).toEqual([""].slice(1));
  });

  it("stops at the books' start and leaves out removed, pending and other accounts' rows", async () => {
    state.db.bank_transactions!.push(
      row("gone", "chk", "2025-05-01", { removed_at: "2026-01-01T00:00:00Z" }),
      row("waiting", "chk", "2025-05-02", { pending: true }),
      row("theirs", "old", "2025-05-03"),
      row("kept", "chk", "2025-05-04"),
    );
    expect(lines(await download("chk", { year: "2025" }))).toEqual(["05/04/2025,kept,-12.50", "11/03/2025,p1,-500.00", "11/20/2025,p2,700.00"]);
    expect(lines(await download("chk", { year: "2026" }))).toEqual([]);
  });

  it("is for whoever reads Past Years, and only for what is this community's", async () => {
    state.who = WHO.keeper;
    expect(await download("chk", { year: "2025" })).toContain("p1");
    state.who = WHO.owner;
    expect(await refused(download("chk", { year: "2025" }))).toMatchObject({ status: 403 });
    state.who = WHO.admin;
    expect(await refused(download("nobody", { year: "2025" }))).toMatchObject({ status: 404 });
    expect(await refused(download("chk", { statement: "nope" }))).toMatchObject({ status: 404 });
    expect(await refused(download("chk", {}))).toMatchObject({ status: 400 });
  });
});

describe("This Is the Account I Uploaded (§2.2)", () => {
  const link = (body: Record<string, unknown> = {}) => h.sameAs!(ev({ params: { id: "old" }, body: { orgId: ORG, accountId: "chk", ...body } }));
  const rowOf = (id: string, account: string, date: string, amount: number, extra: Record<string, unknown> = {}) => ({
    id, organization: ORG, account, date, amount, name: id, source: account === "old" ? "upload" : "plaid", pending: false, removed_at: null, match_kind: "none", external_id: `x-${id}`, ...extra,
  });
  const setUp = () => {
    state.db.bank_accounts!.find((a) => a.id === "old")!.mask = "6789";
    state.db.bank_transactions = [
      rowOf("feed1", "chk", "2025-11-03", -500),
      rowOf("up1", "old", "2025-11-03", -500, { unit: "unit-1", note: "March dues" }),
      rowOf("up2", "old", "2025-02-01", 40),
    ];
    state.db.bank_statement_imports = [{ id: "imp", organization: ORG, account: "old", state: "imported" }];
  };

  it("moves rows and statements, keeps the feed's twin with the upload's labels, and deletes the account", async () => {
    setUp();
    state.db.bank_row_lines = [{ id: "line1", organization: ORG, row: "up1" }];
    expect(await link()).toEqual({ moved: 1, merged: 1 });
    expect(state.db.bank_transactions!.map((r) => [r.id, r.account])).toEqual([["feed1", "chk"], ["up2", "chk"]]);
    expect(state.db.bank_transactions![0]).toMatchObject({ unit: "unit-1", note: "March dues", source: "plaid" });
    expect(state.db.bank_row_lines![0]!.row).toBe("feed1");
    expect(state.db.bank_statement_imports![0]!.account).toBe("chk");
    expect(state.db.bank_accounts!.map((a) => a.id)).toEqual(["chk"]);
  });

  it("refuses while a refund is labelled on an uploaded row the feed also has", async () => {
    setUp();
    state.db.bank_transactions!.find((r) => r.id === "up1")!.amount = 500;
    state.db.bank_transactions!.find((r) => r.id === "feed1")!.amount = 500;
    state.db.bank_row_lines = [{ id: "a", organization: ORG, row: "up1", kind: "expense", amount: 500 }];
    expect(await refused(link())).toMatchObject({ status: 409, reason: "refunds_labelled", data: { rows: [{ date: "2025-11-03", amount: 500 }] } });
  });

  it("refuses when both twins are labelled, naming the rows, and writes nothing", async () => {
    setUp();
    state.db.bank_row_lines = [{ id: "a", organization: ORG, row: "up1" }, { id: "b", organization: ORG, row: "feed1" }];
    expect(await refused(link())).toMatchObject({ status: 409, reason: "rows_labelled_twice", data: { rows: [{ date: "2025-11-03", amount: -500 }] } });
    expect(state.db.bank_transactions).toHaveLength(3);
    expect(state.db.bank_accounts).toHaveLength(2);
  });

  it("refuses a different last four, and an account that is not linked", async () => {
    expect(await refused(link())).toMatchObject({ reason: "mask_differs" });
    setUp();
    state.db.bank_accounts!.find((a) => a.id === "chk")!.connection = null;
    expect(await refused(link())).toMatchObject({ reason: "not_linked" });
  });

  it("is admins and the Treasurer only", async () => {
    setUp();
    state.who = WHO.keeper;
    expect(await refused(link())).toMatchObject({ status: 403 });
  });
});
