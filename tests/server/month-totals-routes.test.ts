/**
 * The month sheet's routes (docs/spec-finance-dashboard.md §6): who may type,
 * every refusal, publishing with its statement, and that a closed statement is
 * never opened to owners by what these routes write.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RELATIONS, readSpec, ev } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => {
  const m: any = (await import("./__fixtures__/ideas-db")).sdkMock();
  return { ...m, updateItems: (collection: string, ids: string[], data: any) => ({ cmd: "updateMany", collection, ids, data }) };
});

const ORG = "org-1";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
Object.assign(RELATIONS, { month_totals: { statement: "hoa_financial_reports" }, hoa_financial_reports: { file: "directus_files", organization: "hoa_organizations" } });

const state: any = { who: "treasurer", db: {}, ledger: [], failMonth: false, n: 0 };
const member = (id: string, over: Record<string, unknown>) => ({ id: `m-${id}`, user: id, organization: ORG, status: "active", role: null, first_name: id, last_name: "P", manager_permissions: null, board_member_terms: [], ...over });
const term = (title: string) => [{ title, status: "published", term_start: null, term_end: null }];
const seed = () => ({
  hoa_members: [member("admin", { role: "role-admin" }), member("treasurer", { board_member_terms: term("treasurer") }), member("director", { board_member_terms: term("director") }), member("owner", { member_type: "owner" })],
  hoa_organizations: [{ id: ORG, name: "Oak", modules: { finance_level: "records" }, timezone: "America/New_York", fiscal_year_start_month: 1, month_totals_on: false }],
  finance_funds: [{ id: "f-op", organization: ORG, name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: null }],
  payment_expenses: [],
  past_years: [],
  month_totals: [],
  hoa_financial_reports: [],
  directus_files: [],
}) as Record<string, any[]>;

function request(op: any): any {
  const table = (state.db[op.collection] ??= []);
  if (op.cmd === "read") return readSpec(state.db, { collection: op.collection, ...op.query });
  if (op.cmd === "upload") {
    const row = { id: `file-${++state.n}`, filesize: PDF.length };
    state.db.directus_files.push(row);
    return row;
  }
  if (op.cmd === "create") {
    if (op.collection === "month_totals" && state.failMonth) throw state.failMonth;
    const row = { id: `${op.collection}-${++state.n}`, ...op.data };
    table.push(row);
    return { ...row };
  }
  if (op.cmd === "update") return Object.assign(table.find((r: any) => r.id === op.id), op.data);
  if (op.cmd === "updateMany") return table.filter((r: any) => op.ids.includes(r.id)).map((r: any) => Object.assign(r, op.data));
  if (op.cmd === "delete") {
    state.db[op.collection] = table.filter((r: any) => !op.ids.includes(r.id));
    return null;
  }
  throw new Error(`unexpected ${op.cmd}`);
}

const routes: Record<string, (e: any) => Promise<any>> = {};
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-05-20T15:00:00Z"));
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__parts ?? null);
  vi.stubGlobal("getRouterParam", (e: any, n: string) => e.__params[n]);
  vi.stubGlobal("requireUserSession", async () => {
    if (state.who === "nobody") throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: state.who } };
  });
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => request(op) }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, readSpec(state.db, s)])));
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isStripeLiveMode", () => true);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  vi.stubGlobal("ensureOrgStorage", async () => ({ rootId: "root", map: {} }));
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async () => undefined);
  vi.stubGlobal("ledgerActorFor", async (_o: string, u: any) => ({ userId: u.id, name: "Tess", email: null }));
  vi.stubGlobal("writeAuditEntry", async (e: any) => state.ledger.push(e));
  const load = async (p: Promise<any>) => (await p).default;
  routes.get = await load(import("#core/server/api/org/money/month-totals/index.get"));
  routes.put = await load(import("#core/server/api/org/money/month-totals/[month].put"));
  routes.del = await load(import("#core/server/api/org/money/month-totals/[month].delete"));
  routes.source = await load(import("#core/server/api/org/money/month-totals/source.post"));
});
beforeEach(() => Object.assign(state, { who: "treasurer", db: seed(), ledger: [], failMonth: false }));

const LINES = [{ kind: "income", category: "dues", fund: null, amount: 1000 }, { kind: "expense", category: "utilities", fund: null, amount: 300 }];
const put = (month: string, over: Record<string, unknown> = {}, file: Buffer | null = PDF) => {
  const fields = { orgId: ORG, lines: JSON.stringify(LINES), closing_balance: "5000", ...over };
  const parts: any[] = Object.entries(fields).map(([name, v]) => ({ name, data: Buffer.from(String(v)) }));
  if (file) parts.push({ name: "file", filename: "may.pdf", type: "application/pdf", data: file });
  return routes.put!(ev({ params: { month }, parts }));
};
const del = (month: string, reason?: string) => routes.del!(ev({ params: { month }, body: { orgId: ORG, reason } }));
const source = (month: string, to: string, reason?: string) => routes.source!(ev({ body: { orgId: ORG, month, source: to, reason } }));
const sheet = () => routes.get!(ev({ query: { orgId: ORG } }));
const refused = async (p: Promise<unknown>) => p.then(() => ({ statusCode: 200, message: "" }), (e: any) => ({ statusCode: e.statusCode, message: e.message }));
const spend = (paid_date: string) => state.db.payment_expenses.push({ id: `e-${paid_date}`, organization: ORG, status: "paid", title: "Bill", amount: "77.00", category: "utilities", fund: null, paid_date, expense_date: paid_date });

describe("who may type months", () => {
  it("an admin and the Treasurer; not a director, an owner or a visitor", async () => {
    for (const [who, code] of [["admin", 200], ["treasurer", 200], ["director", 403], ["owner", 403], ["nobody", 401]] as const) {
      state.who = who;
      state.db = seed();
      expect((await refused(routes.get!(ev({ query: { orgId: ORG } })))).statusCode, who).toBe(code);
      expect((await refused(put("2027-03"))).statusCode, who).toBe(code);
      if (code !== 200) expect(state.db.month_totals).toEqual([]);
    }
  });
});

describe("publishing", () => {
  it("files the statement for the board only, turns owners' page on, and tells only the board", async () => {
    expect(await put("2027-03")).toEqual({ month: "2027-03", changed: true, recorded: true });
    expect(state.db.month_totals[0]).toMatchObject({ organization: ORG, month: "2027-03", scope_key: `${ORG}:2027-03`, lines: LINES, closing_balance: 5000 });
    expect(state.db.hoa_financial_reports[0]).toMatchObject({ id: state.db.month_totals[0].statement, report_type: "bank_statement", status: "published", audience: "board", period_start: "2027-03-01", period_end: "2027-03-31", fiscal_year: 2027 });
    expect(state.db.hoa_organizations[0].month_totals_on).toBe(true);
    expect(state.ledger.map((e: any) => [e.event_type, e.visibility])).toEqual([["month_totals_published", "board"]]);
  });

  it("needs a PDF and a closing balance, and a month that has ended", async () => {
    expect(await refused(put("2027-03", {}, null))).toMatchObject({ statusCode: 400, message: expect.stringContaining("PDF") });
    expect((await refused(put("2027-03", {}, Buffer.from("not a pdf")))).statusCode).toBeGreaterThanOrEqual(400);
    expect((await refused(put("2027-03", { closing_balance: "" }))).statusCode).toBe(400);
    expect(await refused(put("2027-05"))).toMatchObject({ statusCode: 409, message: "May 2027 hasn't ended yet." });
    expect((await refused(put("2027-13"))).statusCode).toBe(400);
    expect(state.db.month_totals).toEqual([]);
    expect(state.db.hoa_financial_reports).toEqual([]);
  });

  it("a failed save leaves no report and no file", async () => {
    state.failMonth = new Error("down");
    await expect(put("2027-03")).rejects.toThrow("down");
    expect(state.db.hoa_financial_reports).toEqual([]);
    expect(state.db.directus_files).toEqual([]);
  });

  it("a change needs a reason and keeps the old figures; opening the statement alone needs none", async () => {
    await put("2027-03");
    const changed = JSON.stringify([LINES[0], { ...LINES[1], amount: 350 }]);
    expect((await refused(put("2027-03", { lines: changed }, null))).statusCode).toBe(400);
    await put("2027-03", { lines: changed, reason: "A late bill" }, null);
    expect(state.ledger.at(-1)).toMatchObject({ event_type: "month_totals_changed", visibility: "board", payload: { reason: "A late bill", changes: [expect.objectContaining({ from: 300, to: 350 })] } });
    await put("2027-03", { lines: changed, open: "true" }, null);
    expect(state.db.hoa_financial_reports[0].audience).toBe("owners");
    expect(state.ledger.at(-1)).toMatchObject({ event_type: "month_statement_access_changed", visibility: "board" });
    await put("2027-03", { lines: changed }, null);
    expect(state.db.hoa_financial_reports[0].audience).toBe("board");
    expect(await put("2027-03", { lines: changed }, null)).toMatchObject({ changed: false });
  });

  it("a new PDF replaces the old one in the same report", async () => {
    await put("2027-03");
    const old = state.db.hoa_financial_reports[0].file;
    await put("2027-03", { reason: "Wrong PDF" });
    expect(state.db.hoa_financial_reports).toHaveLength(1);
    expect(state.db.hoa_financial_reports[0].file).not.toBe(old);
    expect(state.db.directus_files.map((f: any) => f.id)).toEqual([state.db.hoa_financial_reports[0].file]);
  });

  it("removing withdraws the statement and needs a reason", async () => {
    await put("2027-03", { open: "true" });
    expect((await refused(del("2027-03"))).statusCode).toBe(400);
    await del("2027-03", "Typed twice");
    expect(state.db.month_totals).toEqual([]);
    expect(state.db.hoa_financial_reports[0]).toMatchObject({ status: "withdrawn", audience: "board" });
    expect(state.db.hoa_organizations[0].month_totals_on).toBe(false);
    expect((await refused(del("2027-03", "again"))).statusCode).toBe(404);
  });
});

describe("one source for a month (spec-finance-year-parts §2.3)", () => {
  /** Books from April 2027, January to March in Past Years. */
  const parts = (shared: boolean) => {
    state.db.hoa_organizations[0].books_start_date = "2027-04-01";
    state.db.past_years = [{ id: "py", organization: ORG, year: 2027, source: "statements", state: "working", shared_at: shared ? "2027-04-10" : null, unshared_at: null }];
    state.db.bank_transactions = [{ id: "b1", organization: ORG, source: "upload", date: "2027-01-15", pending: false, removed_at: null }, { id: "b2", organization: ORG, source: "upload", date: "2027-02-15", pending: false, removed_at: null }];
  };

  it("a year holds a typed, a recorded and a statements month at once", async () => {
    parts(false);
    spend("2027-04-02");
    expect((await refused(put("2027-02"))).statusCode).toBe(200);
    const s = await sheet();
    expect(s.facts["2027-01"]).toMatchObject({ typed: false, statements: true, beforeStart: true, shared: false });
    expect(s.facts["2027-02"]).toMatchObject({ typed: true, statements: true });
    expect(s.facts["2027-04"]).toMatchObject({ typed: false, recorded: true, beforeStart: false, statements: false });
    expect(JSON.stringify(s)).not.toContain("77");
  });

  it("types over recorded money, in and out", async () => {
    spend("2027-02-01");
    state.db.payment_allocations = [{ id: "a", organization: ORG, kind: "payment", amount: "12.00", date: "2027-03-05", fund: null, payment_request: null, transaction: null }];
    const s = await sheet();
    expect(s.facts["2027-02"].recorded).toBe(true);
    expect(s.facts["2027-03"].recorded).toBe(true);
    expect((await refused(put("2027-02"))).statusCode).toBe(200);
  });

  it("a shared month takes no typing; the month after the start does", async () => {
    parts(true);
    expect(await refused(put("2027-03"))).toMatchObject({ statusCode: 409, message: "March 2027 is shared with owners from Past Years. Shorten the sharing there before you type it." });
    expect((await refused(put("2027-04"))).statusCode).toBe(200);
    state.db.past_years[0].unshared_at = "2027-05-01";
    expect((await refused(put("2027-03"))).statusCode).toBe(200);
  });

  it("switches one month, with a reason, and only that month", async () => {
    await put("2027-01");
    await put("2027-02");
    expect(await refused(source("2027-02", "recorded", "x"))).toMatchObject({ statusCode: 409, message: expect.stringContaining("no recorded money") });
    spend("2027-02-03");
    expect((await refused(source("2027-02", "recorded"))).statusCode).toBe(400);
    await source("2027-02", "recorded", "Expenses are in now");
    expect(state.db.month_totals.map((m: any) => [m.month, !!m.set_aside_at])).toEqual([["2027-01", false], ["2027-02", true]]);
    expect(state.ledger.at(-1)).toMatchObject({ event_type: "month_source_changed", visibility: "board", summary: "Tess switched February 2027 on Finances to recorded money: Expenses are in now." });
    expect(await refused(put("2027-02"))).toMatchObject({ statusCode: 409, message: "February 2027 uses recorded money. To use the typed figures again, choose Use Typed Months." });
    expect((await refused(put("2027-03"))).statusCode).toBe(200);
    await source("2027-02", "typed", "A mistake");
    expect(state.db.month_totals.every((m: any) => !m.set_aside_at)).toBe(true);
  });

  it("offers no recorded money before the start, and no typed figures back into a shared month", async () => {
    parts(false);
    await put("2027-03");
    spend("2027-03-03");
    expect(await refused(source("2027-03", "recorded", "x"))).toMatchObject({ statusCode: 409, message: expect.stringContaining("before your books start") });
    state.db.month_totals[0].set_aside_at = "2027-04-01";
    state.db.past_years[0].shared_at = "2027-04-10";
    expect(await refused(source("2027-03", "typed", "x"))).toMatchObject({ statusCode: 409, message: expect.stringContaining("Shorten the sharing") });
  });
});
