/**
 * The budget routes (docs/plan-finance-dashboard.md §4, §5a): an owner reads an
 * adopted budget and never a draft; only an admin or the Treasurer writes;
 * editing an adopted budget needs a reason, which the ledger records with the
 * old figures; a budget starts from last year's spending.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const LENOX = "org-lenox";
let me: Record<string, unknown>;
let org: Record<string, unknown>;
let budgets: any[];
let lines: any[];
let ledger: any[];
let writes: any[];
let created: any[];
let body: any;
/** Past Years' statements: what the second and third reads answer. */
let past: { start: string | null; years: any[]; rows: any[]; lines: any[]; covered?: any[] };

vi.mock("@directus/sdk", async (orig) => ({
  ...((await orig()) as object),
  createItems: (collection: string, rows: unknown) => ({ op: "create", collection, rows }),
  updateItemsBatch: (collection: string, rows: unknown) => ({ op: "update", collection, rows }),
  deleteItems: (collection: string, ids: unknown) => ({ op: "delete", collection, ids }),
  updateItem: (collection: string, id: unknown, data: unknown) => ({ op: "touch", collection, id, data }),
  readItem: (collection: string, id: unknown) => ({ op: "read", collection, id }),
}));

/** The budget row as the save check reads it, set per test. */
let stored: { date_updated: string | null; user_updated?: { first_name: string; last_name: string } | null } | null;

beforeEach(async () => {
  me = { member_type: "owner", units: [] };
  org = { id: LENOX, name: "Lenox", timezone: "America/New_York", fiscal_year_start_month: 1, owners_see_finances: true, modules: {} };
  budgets = [
    { id: "b-draft", fiscal_year: 2027, fund: null, state: "draft" },
    { id: "b-adopted", fiscal_year: 2026, fund: null, state: "adopted", adopted_on: "2025-11-18", document: { id: "r-1", title: "2026 Operating budget", file: "file-1", status: "published", audience: "owners" } },
  ];
  lines = [
    { id: "l-1", budget: "b-draft", kind: "expense", category: "landscaping", amount: "1200.00", months: null },
    { id: "l-2", budget: "b-adopted", kind: "expense", category: "insurance", amount: "4000.00", months: null },
  ];
  ledger = [];
  writes = [];
  created = [];
  past = { start: null, years: [], rows: [], lines: [] };
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("isStripeLiveMode", () => true);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("getRouterParam", (e: any) => e?.__id);
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u-1" } }));
  stored = null;
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.op === "read") return stored;
      writes.push(op);
      return op.op === "touch" ? { date_updated: "2026-12-12T15:00:00.000Z" } : null;
    },
  }));
  vi.stubGlobal("writeAuditEntry", async (e: any) => ledger.push(e));
  vi.stubGlobal("ledgerActorFor", async () => ({ userId: "u-1", name: "Tess Treasurer", email: null }));
  vi.stubGlobal("createAs", async (collection: string, row: any, userId: string) => {
    created.push({ collection, row, userId });
    return { id: "b-new", ...row };
  });
  const addons = await import("#core/server/utils/addons");
  vi.spyOn(addons, "requireModule").mockResolvedValue(undefined as never);
  vi.spyOn(addons, "requireAnyModule").mockResolvedValue(undefined as never);
  vi.spyOn(addons, "rememberOrgGate").mockImplementation((_e: any, _o: any, rows: any) => rows[addons.ORG_GATE_KEY]?.[0] ?? null);
  const funds = await import("#core/server/utils/funds");
  vi.spyOn(funds, "ensureFunds").mockImplementation(async (_o: string, existing?: any[]) => existing ?? []);
  vi.spyOn(funds, "resolveFund").mockImplementation(async (_o: string, id: any, existing?: any[]) => existing!.find((f) => f.id === (id ?? "f-op")));
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("orgHatsFrom", access.orgHatsFrom);
  const approvalsMod = await import("#core/server/utils/money-approvals");
  for (const k of ["orgMembersSpec", "seatsOfMembers"]) vi.stubGlobal(k, (approvalsMod as any)[k]);
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    if (specs.imports) return { rows: past.rows, lines: past.lines, imports: [] };
    if (!specs.members) {
      return {
        startOrg: [{ id: LENOX, books_start_date: past.start }],
        startOpening: [],
        pastYears: past.years,
        allocations: [{ kind: "payment", amount: "300.00", date: "2026-02-01", fund: null, payment_request: { id: "c-1", request_type: "monthly_dues" }, transaction: null }],
        expenses: [{ id: "e-1", status: "paid", title: "Mowing", amount: "120.00", category: "landscaping", fund: null, paid_date: "2026-03-01" }],
      };
    }
    return {
      members: [{ id: "m-1", user: "u-1", first_name: "Pat", last_name: "Owner", status: "active", role: null, manager_permissions: null, board_member_terms: [], ...me }],
      orgGate: [org],
      [addons.ORG_GATE_KEY]: [org],
      funds: [{ id: "f-op", organization: LENOX, name: "Operating", kind: "operating", status: "active", owner_visible: true }],
      budgets,
      budgetLines: lines,
      startOrg: [{ id: LENOX, books_start_date: past.start }],
      pastYears: past.years,
      coveredLines: past.covered ?? [],
    };
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const list = async (year: string) => ((await import("#core/server/api/org/money/budgets/index.get")).default as any)({ __query: { orgId: LENOX, year } });
const create = async (from: string, year = 2028) => {
  body = { orgId: LENOX, year, from };
  return ((await import("#core/server/api/org/money/budgets/index.post")).default as any)({});
};
const patch = async (id: string, amount: number, reason?: string, expect?: { date_updated: string | null }) => {
  body = { orgId: LENOX, lines: [{ kind: "expense", category: "insurance", amount }], ...(reason ? { reason } : {}), ...(expect ? { expect } : {}) };
  return ((await import("#core/server/api/org/money/budgets/[id].patch")).default as any)({ __id: id });
};
const treasurer = () => (me = { member_type: "owner", units: [], board_member_terms: [{ title: "treasurer", status: "published", term_start: "2026-01-01", term_end: null }] });

describe("who reads a budget", () => {
  it("an owner cannot read a draft", async () => {
    const res = await list("2027");
    expect(res.budgets).toEqual([]);
    expect(res.canWrite).toBe(false);
    expect(JSON.stringify(res)).not.toContain("b-draft");
    expect(JSON.stringify(res)).not.toContain("1200");
  });

  it("an owner reads an adopted one with its posted PDF, and not one posted for the board", async () => {
    expect((await list("2026")).budgets[0]).toMatchObject({ id: "b-adopted", state: "adopted", document: { fileId: "file-1" } });
    budgets[1].document.audience = "board";
    expect((await list("2026")).budgets[0].document).toBeNull();
  });

  it("an owner is refused when the community hides Finances; a tenant always", async () => {
    org.owners_see_finances = false;
    await expect(list("2026")).rejects.toMatchObject({ statusCode: 403 });
    org.owners_see_finances = true;
    me = { member_type: "tenant", units: [] };
    await expect(list("2026")).rejects.toMatchObject({ statusCode: 403 });
  });

  it("an owner cannot write", async () => {
    await expect(create("blank")).rejects.toMatchObject({ statusCode: 403 });
    await expect(patch("b-draft", 1)).rejects.toMatchObject({ statusCode: 403 });
    expect(writes).toEqual([]);
  });

  it("the Treasurer reads the draft and may write", async () => {
    treasurer();
    const res = await list("2027");
    expect(res.canWrite).toBe(true);
    expect(res.budgets[0]).toMatchObject({ id: "b-draft", state: "draft", fundId: "f-op" });
  });
});

describe("start from", () => {
  it("last year's actuals, with the author and the Operating scope", async () => {
    treasurer();
    const res = await create("actuals", 2027 + 1);
    expect(res.budget.lines).toEqual([]);
    budgets = [];
    const made = await create("actuals", 2027);
    expect(created.at(-1)).toMatchObject({ collection: "budgets", userId: "u-1", row: { fund: null, scope_key: `${LENOX}:2027:operating`, state: "draft" } });
    expect(made.budget.lines).toEqual([
      { kind: "income", category: "dues", amount: 300, months: null },
      { kind: "expense", category: "landscaping", amount: 120, months: null },
    ]);
  });

  it("a year kept in Past Years counts, each month once, and says what is not labelled", async () => {
    treasurer();
    budgets = [];
    past = {
      start: "2026-03-01",
      years: [{ year: 2026 }, { year: 2025 }],
      rows: [
        { id: "r-1", date: "2026-01-09", amount: "-480.00", account: "a-1" },
        { id: "r-2", date: "2026-01-10", amount: "-50.00", account: "a-1" },
        { id: "r-3", date: "2026-01-11", amount: "-75.00", account: "a-1" },
        { id: "r-5", date: "2026-03-01", amount: "-120.00", account: "a-1" },
        { id: "r-4", date: "2025-02-11", amount: "-999.00", account: "a-1" },
      ],
      lines: [
        { row: "r-1", amount: "-480.00", kind: "expense", category: "utilities", confirmed_by: "u-1" },
        { row: "r-3", amount: "-75.00", kind: "owner_refund", confirmed_by: "u-1" },
        { row: "r-5", amount: "-120.00", kind: "expense", category: "landscaping", confirmed_by: "u-1" },
        { row: "r-4", amount: "-999.00", kind: "expense", category: "insurance", confirmed_by: "u-1" },
      ],
    };
    const made = await create("actuals", 2027);
    // January is the statements'. March is in both, and is the books': its mowing counts once.
    expect(made.budget.lines).toEqual([
      { kind: "income", category: "dues", amount: 300, months: null },
      { kind: "expense", category: "utilities", amount: 480, months: null },
      { kind: "expense", category: "landscaping", amount: 120, months: null },
    ]);
    expect(made.notLabelled).toBe(50);
    expect(made.nothingRecorded).toBe(false);
  });

  it("one budget per year and fund", async () => {
    treasurer();
    await expect(create("blank", 2027)).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("editing", () => {
  it("a draft changes without a reason and writes no ledger entry", async () => {
    treasurer();
    await expect(patch("b-draft", 500)).resolves.toMatchObject({ changed: 2 });
    expect(writes.map((w) => w.op).sort()).toEqual(["create", "delete", "touch"]);
    expect(ledger).toEqual([]);
  });

  it("an adopted budget needs a reason, and the ledger keeps the old figures", async () => {
    treasurer();
    await expect(patch("b-adopted", 4500)).rejects.toMatchObject({ statusCode: 400, data: { reason: "reason_required" } });
    expect(writes).toEqual([]);
    await expect(patch("b-adopted", 4500, "The premium rose")).resolves.toMatchObject({ changed: 1, recorded: true });
    const before = { changed_on: "2026-12-12", reason: "The premium rose", lines: [{ kind: "expense", category: "insurance", amount: 4000, months: null }] };
    expect(writes).toEqual([
      // What it said before is kept first (docs/spec-finance-dashboard.md §10).
      { op: "touch", collection: "budgets", id: "b-adopted", data: { earlier_versions: [before] } },
      { op: "update", collection: "budget_lines", rows: [{ id: "l-2", amount: 4500, months: null }] },
      // Lines have no stamp of their own: the budget row is restamped for the save check.
      { op: "touch", collection: "budgets", id: "b-adopted", data: { state: "adopted" } },
    ]);
    expect(ledger[0]).toMatchObject({ event_type: "budget_changed", visibility: "owners" });
    expect(ledger[0].summary).toContain("The premium rose. Insurance $4,000.00 → $4,500.00.");
    expect(ledger[0].payload.changes[0]).toMatchObject({ from: 4000, to: 4500 });
  });

  it("a change is dated by the board; a typing mistake keeps no earlier figures", async () => {
    treasurer();
    const edit = async (extra: object) => {
      body = { orgId: LENOX, lines: [{ kind: "expense", category: "insurance", amount: 4500 }], reason: "Came in lower", ...extra };
      return ((await import("#core/server/api/org/money/budgets/[id].patch")).default as any)({ __id: "b-adopted" });
    };
    await expect(edit({ changed_on: "2026-12-13" })).rejects.toMatchObject({ statusCode: 400 });
    expect(writes).toEqual([]);
    expect((await edit({ changed_on: "2026-02-03" })).budget.versions).toMatchObject([{ changed_on: "2026-02-03", lines: [{ amount: 4000 }] }]);
    expect(ledger[0].summary).toContain("budget, as of ");
    writes = [];
    expect((await edit({ typo: true })).budget.versions).toEqual([]);
    expect(writes.some((w) => w.data?.earlier_versions)).toBe(false);
    budgets[1].earlier_versions = [{ changed_on: "2026-06-01", reason: "x", lines: [] }];
    await expect(edit({ changed_on: "2026-02-03" })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("offers every year since the first with spending, to the board only", async () => {
    past.years = [{ year: 2022, shared_at: null }];
    expect((await list("2026")).years).not.toContain(2022);
    treasurer();
    expect((await list("2026")).years).toEqual([2027, 2026, 2025, 2024, 2023, 2022]);
  });

  it("the same figures change nothing", async () => {
    treasurer();
    await expect(patch("b-adopted", 4000)).resolves.toMatchObject({ changed: 0 });
    expect(ledger).toEqual([]);
  });

  it("another community's budget is not found", async () => {
    treasurer();
    await expect(patch("b-elsewhere", 1, "x")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("the save check (docs/spec-presence.md §3)", () => {
  it("a stale budget answers 409 changed with who saved, and writes nothing", async () => {
    treasurer();
    stored = { date_updated: "2026-12-12T14:00:00.000Z", user_updated: { first_name: "Dana", last_name: "Board" } };
    await expect(patch("b-draft", 500, undefined, { date_updated: "2026-12-12T13:00:00.000Z" })).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "changed", by: "Dana Board", at: "2026-12-12T14:00:00.000Z" },
    });
    expect(writes).toEqual([]);
  });

  it("a current stamp saves and answers the new stamp", async () => {
    treasurer();
    stored = { date_updated: "2026-12-12T14:00:00.000Z" };
    await expect(patch("b-draft", 500, undefined, { date_updated: "2026-12-12T14:00:00.000Z" })).resolves.toMatchObject({
      date_updated: "2026-12-12T15:00:00.000Z",
    });
  });

  it("adopting figures that changed since the sheet opened answers 409 and adopts nothing", async () => {
    treasurer();
    stored = { date_updated: "2026-12-12T14:00:00.000Z" };
    const part = (name: string, data: string) => ({ name, data: Buffer.from(data) });
    vi.stubGlobal("readMultipartFormData", async () => [part("orgId", LENOX), part("expect_date_updated", "2026-12-12T13:00:00.000Z")]);
    const adopt = async () => ((await import("#core/server/api/org/money/budgets/[id]/adopt.post")).default as any)({ __id: "b-draft" });
    await expect(adopt()).rejects.toMatchObject({ statusCode: 409, data: { code: "changed" } });
    expect(writes).toEqual([]);
    vi.stubGlobal("readMultipartFormData", async () => [part("orgId", LENOX), part("expect_date_updated", "2026-12-12T14:00:00.000Z")]);
    await expect(adopt()).resolves.toMatchObject({ budget: { state: "adopted" } });
  });

  it("the same figures are not checked: nothing would be overwritten", async () => {
    treasurer();
    stored = { date_updated: "2026-12-12T14:00:00.000Z" };
    await expect(patch("b-adopted", 4000, undefined, { date_updated: "2026-12-01T00:00:00.000Z" })).resolves.toMatchObject({ changed: 0 });
  });
});

describe("adopting with the PDF", () => {
  it("a press that failed after filing, pressed again, keeps one report with the new PDF and one ledger line", async () => {
    treasurer();
    const reports = await import("#core/server/utils/financial-reports");
    let n = 0;
    vi.spyOn(reports, "storeFinancialReportFile").mockImplementation(async () => ({ id: `file-${++n}` }) as never);
    const recorded = vi.spyOn(reports, "recordReportEntry").mockResolvedValue(undefined as never);
    vi.stubGlobal("addOrgStorageUsage", async () => undefined);
    vi.stubGlobal("ingestItem", async () => undefined);
    const filed = new Set<string>();
    vi.stubGlobal("createAs", async (_c: string, row: any) => {
      if (filed.has(row.id)) throw { errors: [{ extensions: { code: "RECORD_NOT_UNIQUE" } }] };
      filed.add(row.id);
      return row;
    });
    const part = (name: string, data: string, filename?: string) => ({ name, data: Buffer.from(data), filename });
    vi.stubGlobal("readMultipartFormData", async () => [part("orgId", LENOX), part("file", "%PDF-", "b.pdf")]);
    let fail = true;
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async (op: any) => {
        if (fail) throw new Error("down");
        writes.push(op);
      },
    }));
    const adopt = async () => ((await import("#core/server/api/org/money/budgets/[id]/adopt.post")).default as any)({ __id: "b-draft" });
    await expect(adopt()).rejects.toThrow("down");
    fail = false;
    await expect(adopt()).resolves.toMatchObject({ budget: { state: "adopted", document: { fileId: "file-2" } } });
    expect(filed.size).toBe(1);
    expect(recorded).toHaveBeenCalledTimes(1);
  });
});

describe("payments that cover many months (docs/spec-finance-dashboard.md §9)", () => {
  const months = Array.from({ length: 24 }, (_, i) => ({ month: `${2026 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, cents: -5000 }));
  const covered = { id: "x", amount: "-1200.00", category: "utilities", fund: null, for_months: months, vendor: { id: "v", company: "Acme" }, row: { id: "r", date: "2026-01-09", source: "upload" } };

  it("starts a budget from one year's share of a two-year payment, and a smaller one as it was paid", async () => {
    treasurer();
    past = {
      start: "2027-01-01",
      years: [{ year: 2026 }],
      rows: [{ id: "r", date: "2026-01-09", amount: "-1200.00", account: "a-1" }, { id: "r2", date: "2026-01-10", amount: "-90.00", account: "a-1" }],
      lines: [
        { row: "r", amount: "-1200.00", kind: "expense", category: "utilities", confirmed_by: "u-1", for_months: months, vendor: { id: "v", company: "Acme" } },
        { row: "r2", amount: "-90.00", kind: "expense", category: "insurance", confirmed_by: "u-1" },
      ],
    };
    budgets = [];
    const made = await create("actuals", 2027);
    expect(made.budget.lines.filter((l: any) => l.kind === "expense").map((l: any) => [l.category, l.amount]).sort()).toEqual([["insurance", 90], ["landscaping", 120], ["utilities", 600]]);
  });

  it("says so under the line for the year, and keeps the name and an unshared month from an owner", async () => {
    treasurer();
    past = { start: "2027-01-01", years: [{ year: 2026 }], rows: [], lines: [], covered: [covered] };
    expect((await list("2027")).prepaid).toEqual([{ fundId: "f-op", category: "utilities", note: "$600 for Acme is already paid, through December 2027. $1,200 ÷ 24 months = $50 a month." }]);
    me = { member_type: "owner", units: [] };
    budgets[0].state = "adopted";
    expect((await list("2027")).prepaid).toEqual([]);
    past.years = [{ year: 2026, shared_at: "2026-12-01" }];
    expect((await list("2027")).prepaid[0].note).toBe("$600 is already paid, through December 2027. $1,200 ÷ 24 months = $50 a month.");
    org.owners_see_vendors = true;
    expect((await list("2027")).prepaid[0].note).toContain("for Acme");
  });
});
