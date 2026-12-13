/**
 * Past Years: statement uploads (docs/spec-past-books.md §2, §13, PB.2).
 *
 * The community's books start on 2026-01-01. "chk" is linked to the bank and
 * its feed starts on 2025-11-03; "old" is an account kept from statements.
 * The fixtures are a year (2025) of one account, 148 rows, opening
 * $43,210.99 and closing $237,868.22 (tests/fixtures/statements).
 */
import { readFileSync } from "node:fs";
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
    name === "file" ? { name, filename: "statement.csv", data: Buffer.from(String(v)) } : { name, data: Buffer.from(typeof v === "string" ? v : JSON.stringify(v)) });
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
  h.preview = (await import("#core/server/api/org/past-books/imports/preview.post")).default;
  h.import = (await import("#core/server/api/org/past-books/imports/index.post")).default;
  h.remove = (await import("#core/server/api/org/past-books/imports/[id].delete")).default;
  h.account = (await import("#core/server/api/org/past-books/accounts.post")).default;
});

beforeEach(() => {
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
  const lines = file("year-signed.csv").split("\r\n");
  const cut = [...lines.slice(0, 60), ...lines.slice(61)].join("\r\n");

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
    first.unit = "u1";
    expect((await refused(removeIt(imp.id))).reason).toBe("import_in_use");
    first.unit = null;
    expect(await removeIt(imp.id, { reason: "Wrong account" })).toMatchObject({ removed: 148, import: { state: "removed" } });
    expect(uploaded()).toHaveLength(0);
    expect(state.db.bank_statement_imports![0]).toMatchObject({ state: "removed", removed_reason: "Wrong account" });
    expect(await removeIt(imp.id)).toMatchObject({ already: true });
    // The same file can come back in.
    expect((await importIt({ accountId: "old", file: file("year.ofx") })).written).toBe(148);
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

  it("the demo community is read only", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.is_demo = true;
    expect((await refused(importIt({ accountId: "old", file: file("year.ofx") }))).reason).toBe("demo_read_only");
  });
});
