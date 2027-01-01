/**
 * GET /api/org/money/finances: the board answer for a seat, an admin and the
 * bookkeeper grant; the owner answer for an owner unless the community turned
 * it off; 403 for a tenant and a manager without the grant; one batched read.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const LENOX = "00000000-0000-4000-8000-0000000000bb";
let session: { user: { id: string } } | null;
let me: Record<string, unknown>;
let org: Record<string, unknown>;
let modules: Record<string, boolean>;
let batches: any[];
let sharedYears: Array<{ year: number; shared_at?: string | null; unshared_at?: string | null }>;
let months: any[];
let bankAccounts: any[];

beforeEach(async () => {
  session = { user: { id: "u-1" } };
  me = { member_type: "owner", units: [] };
  org = { id: LENOX, timezone: "America/New_York", fiscal_year_start_month: 1, owners_see_finances: true, owners_see_vendors: false, quickbooks_leads: false };
  modules = { expenses: true, bank_feed: true };
  batches = [];
  sharedYears = [];
  months = [];
  bankAccounts = [];
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-03-20T15:00:00Z"));
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("isStripeLiveMode", () => true);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("requireUserSession", async () => {
    if (!session) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return session;
  });
  vi.stubGlobal("requireModule", async (_e: any, _o: string, key: string) => {
    if (!modules[key]) throw Object.assign(new Error("module_off"), { statusCode: 404 });
  });
  vi.stubGlobal("orgGateOf", async () => ({ modules }));
  vi.stubGlobal("moduleOn", (m: Record<string, boolean>, k: string) => m?.[k] !== false);
  vi.stubGlobal("gateOn", (o: { modules?: Record<string, boolean> } | null, k: string) => !!o && o.modules?.[k] !== false);
  // The layout map rereads once a day has passed, which the New Year test does.
  vi.spyOn(await import("#core/server/utils/directus-graphql"), "liveFieldsOf").mockReturnValue([]);
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("orgHatsFrom", access.orgHatsFrom);
  const approvalsMod = await import("#core/server/utils/money-approvals");
  vi.stubGlobal("numericMoney", access.numericMoney);
  for (const k of ["orgMembersSpec", "seatsOfMembers"]) vi.stubGlobal(k, (approvalsMod as any)[k]);
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches.push(specs);
    // The second read, only when a past year is shared: its bank rows and their labelled lines.
    if (specs.lines && specs.rows) {
      return {
        rows: [
          { id: "r-1", date: "2026-03-10", amount: "-500.00", account: "a-1" },
          { id: "r-2", date: "2026-04-01", amount: "800.00", account: "a-1" },
          { id: "r-3", date: "2026-05-01", amount: "-60.00", account: "a-1" },
        ],
        lines: [
          { row: "r-1", amount: "-500.00", kind: "expense", unit: null, fund: null, category: "insurance", for_months: null, confirmed_by: "u-9" },
          { row: "r-2", amount: "800.00", kind: "owner_payment", unit: "unit-4B", fund: "f-op", category: "dues", for_months: null, confirmed_by: "u-9" },
        ],
      };
    }
    return {
      pastYears: sharedYears,
      typedMonths: months,
      members: [
        { id: "m-1", user: "u-1", first_name: "Pat", last_name: "Owner", status: "active", role: null, manager_permissions: null, board_member_terms: [], ...me },
        { id: "m-2", user: "u-2", first_name: "Jane", last_name: "Doe", status: "active", role: null, member_type: "owner", board_member_terms: [] },
      ],
      org: [org],
      funds: [
        { id: "f-op", name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: null },
        { id: "f-res", name: "Reserve", kind: "reserve", status: "active", owner_visible: false, opening_balance_date: null },
      ],
      allocations: [
        { kind: "payment", amount: "300.00", date: "2027-02-01", fund: null, payment_request: { id: "c-1", request_type: "monthly_dues" }, transaction: { method: "card" } },
        { kind: "payment", amount: "25.00", date: "2027-02-01", fund: null, payment_request: { id: "c-2", request_type: "late_fee" }, transaction: { method: "card" } },
        { kind: "payment", amount: "900.00", date: "2027-02-01", fund: "f-res", payment_request: { id: "c-3", request_type: "monthly_dues" }, transaction: { method: "card" } },
      ],
      expenses: [
        { id: "e-1", status: "paid", title: "Mowing", amount: "120.00", category: "landscaping", fund: null, paid_date: "2027-03-01", expense_date: "2027-02-28", vendor: "Acme", vendor_ref: { id: "v-1", name: "Acme Lawns", hoa_member: null } },
        { id: "e-2", status: "paid", title: "Refund Jane Doe", amount: "40.00", category: "other", fund: null, paid_date: "2027-03-02", expense_date: null, vendor: "Jane Doe", vendor_ref: null },
      ],
      budgets: [{ id: "b-1", fiscal_year: 2027, fund: null, state: "adopted" }],
      budgetLines: [{ budget: "b-1", kind: "expense", category: "landscaping", amount: "1200.00", months: null }],
      bank: [{ amount: "-50.00", date: "2027-03-05", match_kind: "none" }],
      bills: [
        { id: "e-3", status: "approved", amount: "200.00", fund: null },
        { id: "e-4", status: "submitted", amount: "50.00", fund: "f-res" },
      ],
      transfers: [],
      bankAccounts,
      openCharges: [
        { id: "c-9", status: "pending", source: null, amount: "100.00", amount_remaining: "100.00", fund: null },
        { id: "c-10", status: "overdue", source: null, amount: "40.00", amount_remaining: null, fund: "f-res" },
        { id: "c-11", status: "draft", source: null, amount: "999.00", amount_remaining: null, fund: null },
      ],
    };
  });
});

afterEach(() => vi.useRealTimers());

const call = async (query: Record<string, string>) =>
  ((await import("#core/server/api/org/money/finances.get")).default as any)({ __query: query });

describe("GET /api/org/money/finances", () => {
  it("401 without a session, 400 without orgId", async () => {
    session = null;
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 401 });
    session = { user: { id: "u-1" } };
    await expect(call({})).rejects.toMatchObject({ statusCode: 400 });
  });

  it("reads once, for this org only", async () => {
    await call({ orgId: LENOX });
    expect(batches).toHaveLength(1);
    for (const k of ["funds", "allocations", "expenses", "budgets", "budgetLines", "bank"]) expect(batches[0][k].filter.organization).toEqual({ _eq: LENOX });
    expect(batches[0].expenses.filter.status).toEqual({ _eq: "paid" });
    expect(batches[0].allocations.fields).toContain("transaction.method");
  });

  it("gives the board the four-number line from each owner's function, and an owner none", async () => {
    me = { role: "role-admin" };
    const board = await call({ orgId: LENOX });
    // Cash: 325 - 160 in Operating + 900 in Reserve; dues: the open charges, not the draft; bills: approved + submitted.
    expect(board.position).toEqual({ cashSource: "books", cash: 1065, duesOwed: 140, billsToPay: 250, leaves: 955 });
    expect(batches[0].bills.filter.status).toEqual({ _in: ["submitted", "approved"] });
    me = { member_type: "owner", units: [] };
    expect((await call({ orgId: LENOX })).position).toBeNull();
  });

  it("cash is the bank accounts' stored balances when connected and visible, else book cash", async () => {
    me = { role: "role-admin" };
    bankAccounts = [
      { id: "a-1", status: "active", balance_current: "1200.10" },
      { id: "a-2", status: null, balance_current: 300.2 },
      { id: "a-3", status: "disconnected", balance_current: "999" },
      { id: "a-4", status: "statements", balance_current: "5" },
      { id: "a-5", status: "active", balance_current: null },
    ];
    let p = (await call({ orgId: LENOX })).position;
    expect(p).toEqual({ cashSource: "bank", cash: 1500.3, duesOwed: 140, billsToPay: 250, leaves: 1390.3 });
    expect(batches[0].bankAccounts.filter.organization).toEqual({ _eq: LENOX });
    bankAccounts = [];
    p = (await call({ orgId: LENOX })).position;
    expect(p).toMatchObject({ cashSource: "books", cash: 1065, leaves: 955 });
    bankAccounts = [{ id: "a-1", status: "active", balance_current: "1200.10" }];
    modules.bank_feed = false;
    expect((await call({ orgId: LENOX })).position).toMatchObject({ cashSource: "books", cash: 1065 });
  });

  it("gives an owner the owner answer: visible funds, Fees one figure, no ids", async () => {
    const r = await call({ orgId: LENOX, category: "other" });
    expect(r.viewer).toBe("owner");
    expect(r.moneyIn).toBe(325);
    expect(r.moneyOut).toBe(160);
    expect(r.incomeByType.map((i: any) => i.key)).toEqual(["dues", "fees"]);
    expect(r.byVendor).toBeNull();
    expect(r.atBankNoCategory).toBeNull();
    // YP.1 (§2.5): the first recorded row is February's, so January has no records and no budget.
    expect(r.budget).toMatchObject({ expense: 200, status: "under" });
    expect(r.lines).toEqual([{ date: "2027-03-02", title: "Refund to an owner", amount: 40 }]);
    const json = JSON.stringify(r);
    for (const id of ["m-1", "m-2", "v-1", "e-1", "e-2", "c-1", "f-res", "Jane Doe"]) expect(json).not.toContain(id);
  });

  it("403 for an owner when the community turned owners_see_finances off", async () => {
    org.owners_see_finances = false;
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("403 for a tenant, and for a manager without the bookkeeper grant", async () => {
    me = { member_type: "tenant", units: [] };
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 403 });
    me = { member_type: null, role: "role-pm", manager_permissions: { projects: true } };
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("gives the board answer to an admin, a board seat and the bookkeeper grant", async () => {
    me = { role: "role-admin" };
    const admin = await call({ orgId: LENOX, category: "landscaping" });
    expect(admin.viewer).toBe("board");
    expect(admin.moneyIn).toBe(1225);
    expect(admin.atBankNoCategory).toEqual({ count: 1, total: 50 });
    expect(admin.lines).toEqual([{ date: "2027-03-01", title: "Mowing", amount: 120, vendor: "Acme Lawns", expenseId: "e-1" }]);

    me = { board_member_terms: [{ title: "treasurer", status: "published", term_start: null, term_end: null }] };
    expect((await call({ orgId: LENOX })).viewer).toBe("board");

    me = { member_type: null, role: "role-pm", manager_permissions: { bookkeeper: true } };
    expect((await call({ orgId: LENOX })).viewer).toBe("board");
  });

  it("404 when the expenses module is off; no bank line without the bank feed", async () => {
    me = { role: "role-admin" };
    modules.bank_feed = false;
    expect((await call({ orgId: LENOX })).atBankNoCategory).toBeNull();
    modules.expenses = false;
    modules.financial_reports = false;
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("late on New Year's Eve here, next year in UTC, still reads this year's budget", async () => {
    vi.setSystemTime(new Date("2028-01-01T03:00:00Z"));
    const r = await call({ orgId: LENOX });
    expect(r.year).toBe(2027);
    expect(r.budget).not.toBeNull();
    expect(batches[0].budgets.filter.fiscal_year._in).toContain(2027);
  });

  it("404 for an owner asking for a fund hidden from owners", async () => {
    await expect(call({ orgId: LENOX, fund: "f-res" })).rejects.toMatchObject({ statusCode: 404 });
    me = { role: "role-admin" };
    expect((await call({ orgId: LENOX, fund: "f-res" })).moneyIn).toBe(900);
  });
});

describe("the vendor read", () => {
  it("asks for the vendor's company, its name (hoa_vendors.company), not only the contact person", async () => {
    const { financeRowSpecs } = await import("#core/server/utils/finance-rows");
    expect(financeRowSpecs("org-1").expenses.fields).toEqual(expect.arrayContaining(["vendor_ref.company", "vendor_ref.name"]));
  });
});

describe("shared past years (FD.5)", () => {
  it("reads no past rows, and the owner sees no 2026, when nothing is shared", async () => {
    const r = await call({ orgId: LENOX, year: "2026" });
    expect(batches).toHaveLength(1);
    // YP.1 (§5.1): every statements year is read, closed or not, and an owner's answer is cut to the shared ones.
    expect(batches[0].pastYears.filter).toEqual({ organization: { _eq: LENOX }, source: { _eq: "statements" } });
    sharedYears = [{ year: 2026, shared_at: null }, { year: 2025, shared_at: "2027-01-01T00:00:00Z", unshared_at: "2027-01-02T00:00:00Z" }];
    await call({ orgId: LENOX, year: "2026" });
    expect(batches).toHaveLength(2);
    expect(r.yearSources[2026] ?? []).not.toContain("statements");
    expect(r.moneyIn).toBe(0);
  });

  it("a shared 2026 reads beside live 2027 for an owner: figures only, unlabelled money one bar, no ids or names", async () => {
    sharedYears = [{ year: 2026, shared_at: "2027-01-05T00:00:00Z", unshared_at: null }];
    const r = await call({ orgId: LENOX, year: "2026" });
    expect(batches).toHaveLength(2);
    expect(r.yearSources[2026]).toEqual(["statements"]);
    expect(r.years).toEqual(expect.arrayContaining([2027, 2026]));
    expect(r.moneyIn).toBe(800);
    expect(r.moneyOut).toBe(560);
    expect(r.byCategory.map((c: any) => c.label).sort()).toEqual(["Insurance", "Not yet labelled"]);
    expect(r.byVendor).toBeNull();
    expect(r.beforeStart).toBe(false);
    const json = JSON.stringify(r);
    for (const id of ["r-1", "r-2", "a-1", "unit-4B", "u-9", "f-res"]) expect(json).not.toContain(id);
    const live = await call({ orgId: LENOX, year: "2027" });
    expect(live.yearSources[2026]).toEqual(["statements"]);
    expect(live.thisYearAndLast.find((t: any) => t.category === "insurance")).toMatchObject({ thisYear: 0, lastYear: 500 });
    expect(live.moneyOut).toBe(160);
  });
});

describe("months the board typed (docs/spec-finance-dashboard.md §6)", () => {
  const typed = (month: string, audience: string) => ({
    id: `mt-${month}`, month, closing_balance: "5000.00", set_aside_at: null,
    lines: [{ kind: "income", category: "dues", fund: null, amount: 1000 }, { kind: "expense", category: "utilities", fund: null, amount: 300 }, { kind: "expense", category: "other", fund: "f-res", amount: 4321 }],
    statement: { id: `rep-${month}`, title: "Bank statement", status: "published", audience, file: { id: `file-${month}` } },
  });

  it("at Records an owner sees the figures and balances, and only the statements the board opened", async () => {
    modules.expenses = false;
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 404 });
    org.month_totals_on = true;
    months = [typed("2027-01", "board"), typed("2027-02", "owners")];
    const r = await call({ orgId: LENOX, category: "utilities" });
    expect(batches.at(-1).typedMonths.filter).toEqual({ organization: { _eq: LENOX }, set_aside_at: { _null: true } });
    // YP.1 (§2.3): March, not typed, shows its recorded $160.00; February's recorded money stays out.
    expect(r).toMatchObject({ moneyIn: 2000, moneyOut: 760, byVendor: null, totalsOnly: true, lines: [], canTypeMonths: false });
    expect(r.typedMonths.map((m: any) => [m.month, m.closingBalance, m.statement])).toEqual([["2027-01", 5000, null], ["2027-02", 5000, "file-2027-02"]]);
    const json = JSON.stringify(r);
    for (const hidden of ["file-2027-01", "rep-", "4321", "e-1", "Acme"]) expect(json).not.toContain(hidden);
  });

  it("the board reads every statement before any month is typed or opened, and the Treasurer may type", async () => {
    modules.expenses = false;
    me = { board_member_terms: [{ title: "treasurer", status: "published", term_start: null, term_end: null }] };
    expect((await call({ orgId: LENOX })).canTypeMonths).toBe(true);
    months = [typed("2027-01", "board")];
    expect((await call({ orgId: LENOX })).typedMonths[0].statement).toBe("file-2027-01");
    me = { board_member_terms: [{ title: "director", status: "published", term_start: null, term_end: null }] };
    expect((await call({ orgId: LENOX })).canTypeMonths).toBe(false);
  });

  it("a withdrawn statement opens for no one", async () => {
    me = { role: "role-admin" };
    months = [{ ...typed("2027-01", "owners"), statement: { ...typed("2027-01", "owners").statement, status: "withdrawn" } }];
    expect((await call({ orgId: LENOX })).typedMonths[0].statement).toBeNull();
  });
});
