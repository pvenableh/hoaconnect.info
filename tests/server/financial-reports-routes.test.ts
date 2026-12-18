/**
 * The reference-report routes (docs/spec-finance-levels.md §3, §4, Decided):
 * who reads and writes, the owner and books shapes, PDF only, the fiscal year
 * written from the org's start month, the ledger entries' visibility, drafts
 * alone delete, and the module gate. Against a small in-memory community; the
 * memberships are read as the routes read them, so the gates are the real ones.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RELATIONS, readSpec, ev } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

const ORG = "org-1";
const OTHER = "org-2";
const ROLE_ADMIN = "role-admin";
const ROLE_PM = "role-pm";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

Object.assign(RELATIONS, { hoa_financial_reports: { file: "directus_files", organization: "hoa_organizations" } });

const WHO = {
  admin: { userId: "uA", role: ROLE_ADMIN, term: false },
  board: { userId: "uB", role: null, term: true },
  board2: { userId: "uB2", role: null, term: true },
  docs: { userId: "uD", role: ROLE_PM, term: false, grants: { documents: true } },
  noDocs: { userId: "uN", role: ROLE_PM, term: false, grants: { projects: true } },
  owner: { userId: "uO", role: null, term: false },
  pending: { userId: "uP", role: null, term: false, status: "pending" },
  outsider: { userId: "uX", role: null, term: false, none: true },
} as Record<string, any>;

const state: any = { who: "admin", db: {}, ledger: [], failLedger: false, storage: 0, indexed: [], unindexed: [], failIndex: false };

const report = (id: string, extra: Record<string, unknown>) => ({
  id, organization: ORG, title: `Report ${id}`, report_type: "budget", period_start: "2026-01-01", period_end: "2026-12-31", fiscal_year: 2026,
  file: `file-${id}`, source: "board", status: "published", audience: "owners", fund: null, notes: "internal note", published_at: "2026-11-01T00:00:00.000Z",
  published_by: "uA", user_created: "uB", date_created: "2026-11-01T00:00:00.000Z", date_updated: null, ...extra,
});

function seed() {
  const members = Object.entries(WHO)
    .filter(([, w]) => !w.none)
    .map(([k, w]) => ({
      id: `m-${k}`, user: w.userId, organization: ORG, status: w.status ?? "active", role: w.role, first_name: k, last_name: "Person",
      email: null, manager_permissions: w.grants ?? null,
      board_member_terms: w.term ? [{ title: "director", status: "published", term_start: null, term_end: null }] : [],
    }));
  const reports = [
    report("pub-owners", {}),
    report("pub-board", { audience: "board", report_type: "bank_statement" }),
    report("draft", { status: "draft", published_at: null, published_by: null }),
    report("withdrawn", { status: "withdrawn" }),
    { ...report("theirs", {}), organization: OTHER },
  ];
  return {
    hoa_members: members,
    hoa_organizations: [{ id: ORG, name: "Oak HOA", modules: { finance_level: "track" }, fiscal_year_start_month: 7 }, { id: OTHER, name: "Elm" }],
    hoa_financial_reports: reports,
    directus_files: reports.map((r) => ({ id: r.file, filesize: 1234 })),
  } as Record<string, any[]>;
}

let routes: Record<string, (e: any) => Promise<any>>;
let counter = 100;

function request(op: any): any {
  const db = state.db;
  const table = (db[op.collection] ??= []);
  if (op.cmd === "read") return readSpec(db, { collection: op.collection, ...op.query });
  if (op.cmd === "upload") {
    const row = { id: `file-new-${++counter}`, filesize: 0 };
    db.directus_files.push(row);
    return row;
  }
  if (op.cmd === "create") {
    const row = { id: `rep-${++counter}`, date_created: "2026-12-01T00:00:00.000Z", ...op.data, user_created: "app-token-user" };
    table.push(row);
    return { ...row };
  }
  if (op.cmd === "update") {
    const row = table.find((r: any) => r.id === op.id);
    Object.assign(row, op.data);
    return { ...row };
  }
  if (op.cmd === "delete") {
    db[op.collection] = table.filter((r: any) => !op.ids.includes(r.id));
    return null;
  }
  throw new Error(`unexpected ${op.cmd}`);
}

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__parts ?? null);
  vi.stubGlobal("getRouterParam", (e: any, n: string) => e.__params[n]);
  vi.stubGlobal("requireUserSession", async () => {
    if (state.who === "nobody") throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: WHO[state.who].userId, first_name: state.who, last_name: "Person" } };
  });
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => request(op) }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) =>
    Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, readSpec(state.db, s)])));
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === ROLE_ADMIN);
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === ROLE_PM);
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("orgHatsFrom", access.orgHatsFrom);
  const approvals = await import("#core/server/utils/money-approvals");
  vi.stubGlobal("orgMembersSpec", approvals.orgMembersSpec);
  vi.stubGlobal("seatsOfMembers", approvals.seatsOfMembers);
  const createAs = await import("#core/server/utils/create-as");
  vi.stubGlobal("createAs", createAs.createAs);
  vi.stubGlobal("ensureOrgStorage", async () => ({ rootId: "root", map: {} }));
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async (_o: string, n: number) => { state.storage += n; });
  vi.stubGlobal("ledgerActorFor", async (_o: string, u: any) => ({ userId: u.id, name: `${u.first_name} Person`, email: null }));
  vi.stubGlobal("writeAuditEntry", async (entry: any) => {
    if (state.failLedger) throw new Error("ledger down");
    state.ledger.push(entry);
    return "led-1";
  });
  vi.stubGlobal("ingestItem", async (c: string, id: string) => {
    if (state.failIndex) throw new Error("index down");
    state.indexed.push([c, id]);
    return { status: "indexed" };
  });
  vi.stubGlobal("removeItemChunks", async (c: string, id: string) => {
    if (state.failIndex) throw new Error("index down");
    state.unindexed.push([c, id]);
  });
  const utils = await import("#core/server/utils/financial-reports");
  for (const [k, v] of Object.entries(utils)) vi.stubGlobal(k, v);
  const uploads = await import("#core/server/utils/private-uploads");
  vi.stubGlobal("storeRecordUpload", uploads.storeRecordUpload);
  const load = async (p: string) => (await import(/* @vite-ignore */ p)).default;
  routes = {
    list: await load("#core/server/api/org/financial-reports/index.get"),
    create: await load("#core/server/api/org/financial-reports/index.post"),
    patch: await load("#core/server/api/org/financial-reports/[id].patch"),
    del: await load("#core/server/api/org/financial-reports/[id].delete"),
  };
});

beforeEach(() => {
  state.who = "admin";
  state.db = seed();
  state.ledger = [];
  state.failLedger = false;
  state.storage = 0;
  state.indexed = [];
  state.unindexed = [];
  state.failIndex = false;
  counter = 100;
});

const as = (w: string) => (state.who = w);
const list = (q: any = { orgId: ORG }) => routes.list!(ev({ query: q }));
const patch = (id: string, report: any, orgId = ORG) => routes.patch!(ev({ body: { orgId, report }, params: { id } }));
const del = (id: string, orgId = ORG) => routes.del!(ev({ query: { orgId }, params: { id } }));
const status = async (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const upload = (fields: Record<string, string>, file: Buffer | null = PDF, name = "budget.pdf") =>
  routes.create!(ev({
    parts: [
      ...Object.entries({ orgId: ORG, report_type: "budget", period_start: "2026-07-01", period_end: "2027-06-30", ...fields }).map(([k, v]) => ({ name: k, data: Buffer.from(v) })),
      ...(file ? [{ name: "file", filename: name, type: "application/pdf", data: file }] : []),
    ],
  }));
const ids = (r: any) => r.groups.flatMap((g: any) => g.reports.map((x: any) => x.id));

describe("GET: who sees which reports (spec §3)", () => {
  it("a member sees published owners reports only: no draft, withdrawn, board report or note", async () => {
    for (const w of ["owner", "noDocs"]) {
      as(w);
      const r = await list();
      expect(r.shape).toBe("owner");
      expect(ids(r)).toEqual(["pub-owners"]);
      expect(r.viewer.canWrite).toBe(false);
      expect(JSON.stringify(r)).not.toContain("internal note");
    }
  });

  it("an admin, a board seat and a manager with Documents see every report of this community, and the checklist", async () => {
    for (const w of ["admin", "board", "docs"]) {
      as(w);
      const r = await list();
      expect(r.shape).toBe("books");
      expect(ids(r).sort()).toEqual(["draft", "pub-board", "pub-owners", "withdrawn"]);
      expect(r.checklist.items).toHaveLength(4);
      expect(r.viewer.canWrite).toBe(true);
    }
  });

  it("filters by fiscal year and lists the years", async () => {
    state.db.hoa_financial_reports.push(report("old", { fiscal_year: 2025, period_end: "2025-06-30" }));
    const r = await list({ orgId: ORG, fiscalYear: "2025" });
    expect(ids(r)).toEqual(["old"]);
    expect(r.fiscalYears).toEqual([2026, 2025]);
  });

  it("another community's report never appears; a non-member and a pending member are refused", async () => {
    expect(ids(await list())).not.toContain("theirs");
    for (const w of ["outsider", "pending"]) {
      as(w);
      expect(await status(list())).toBe(403);
    }
    as("nobody");
    expect(await status(list())).toBe(401);
    as("admin");
    expect(await status(list({}))).toBe(400);
  });

  it("reports are every level's floor: a stored false still answers, after the role is decided", async () => {
    state.db.hoa_organizations[0].modules = { finance_level: "track", financial_reports: false };
    expect(await status(list())).toBe(200);
    as("outsider");
    expect(await status(list())).toBe(403);
  });
});

describe("POST: upload", () => {
  it("writers only: admin, a board seat, a manager with Documents", async () => {
    for (const w of ["admin", "board", "docs"]) {
      as(w);
      expect(await status(upload({}))).toBe(200);
    }
    for (const w of ["owner", "noDocs", "outsider", "pending"]) {
      as(w);
      expect(await status(upload({}))).toBe(403);
    }
  });

  it("PDF only, and the bytes decide: a PNG named .pdf, no file and a missing type are refused", async () => {
    expect(await status(upload({}, PNG, "budget.pdf"))).toBe(400);
    expect(await status(upload({}, null))).toBe(400);
    expect(await status(upload({ report_type: "nonsense" }))).toBe(400);
    expect(state.db.hoa_financial_reports.filter((r: any) => r.id.startsWith("rep-"))).toHaveLength(0);
  });

  it("creates a draft with the fiscal year from period_end and the org's start month, titled by default", async () => {
    const r = await upload({});
    expect(r.report).toMatchObject({ status: "draft", fiscal_year: 2027, audience: "owners", source: "board", title: "Budget, Jul 2026–Jun 2027" });
    expect(r.recorded).toBeNull();
    expect(state.ledger).toEqual([]);
    expect(state.storage).toBe(PDF.length);
  });

  it("sets the real author in a second write", async () => {
    as("board");
    await upload({});
    const row = state.db.hoa_financial_reports.find((x: any) => x.id.startsWith("rep-"));
    expect(row.user_created).toBe("uB");
  });

  it("publish now writes the ledger entry only, owners-visible for an owners report, board for a board report", async () => {
    const a = await upload({ publish: "true" });
    expect(a.report).toMatchObject({ status: "published", published_by: "uA" });
    const b = await upload({ publish: "true", audience: "board", report_type: "bank_statement" });
    expect(state.ledger.map((e: any) => [e.event_type, e.visibility])).toEqual([
      ["financial_report_published", "owners"],
      ["financial_report_published", "board"],
    ]);
    expect(b.recorded).toBe(true);
  });

  it("a failed ledger write is reported, the report stays", async () => {
    state.failLedger = true;
    const r = await upload({ publish: "true" });
    expect(r.recorded).toBe(false);
    expect(r.report.status).toBe("published");
  });

  it("a stored false does not turn reports off at Records", async () => {
    state.db.hoa_organizations[0].modules = { finance_level: "records", financial_reports: false };
    expect(await status(upload({}))).toBe(200);
  });
});

describe("PATCH: edit, publish, withdraw", () => {
  it("writers only; another community's report is not found", async () => {
    as("owner");
    expect(await status(patch("draft", { title: "x" }))).toBe(403);
    as("noDocs");
    expect(await status(patch("draft", { title: "x" }))).toBe(403);
    as("admin");
    expect(await status(patch("theirs", { title: "x" }))).toBe(404);
  });

  it("edits meta and rewrites fiscal_year when period_end moves", async () => {
    const r = await patch("draft", { title: "Renamed", period_end: "2027-06-30" });
    expect(r.report).toMatchObject({ title: "Renamed", fiscal_year: 2027 });
    expect(state.ledger).toEqual([]);
  });

  it("publishing a draft stamps who and when, and writes the entry", async () => {
    as("docs");
    const r = await patch("draft", { status: "published" });
    expect(r.report).toMatchObject({ status: "published", published_by: "uD" });
    expect(state.ledger[0]).toMatchObject({ event_type: "financial_report_published", visibility: "owners" });
    expect(await status(patch("draft", { status: "published" }))).toBe(409);
  });

  it("withdrawing needs a reason and a published report; the entry follows the audience", async () => {
    expect(await status(patch("pub-board", { status: "withdrawn" }))).toBe(400);
    expect(await status(patch("draft", { status: "withdrawn", reason: "oops" }))).toBe(409);
    await patch("pub-board", { status: "withdrawn", reason: "wrong year" });
    await patch("pub-owners", { status: "withdrawn", reason: "wrong year" });
    expect(state.ledger.map((e: any) => [e.event_type, e.visibility])).toEqual([
      ["financial_report_withdrawn", "board"],
      ["financial_report_withdrawn", "owners"],
    ]);
    expect(state.ledger[0].summary).toContain("wrong year");
  });

  it("Ask the HOA: publish and edits index the report, withdraw removes its chunks, a failing index never fails the request", async () => {
    await patch("draft", { status: "published" });
    await patch("pub-owners", { audience: "board" });
    await patch("pub-board", { status: "withdrawn", reason: "wrong year" });
    expect(state.indexed).toEqual([["hoa_financial_reports", "draft"], ["hoa_financial_reports", "pub-owners"]]);
    expect(state.unindexed).toEqual([["hoa_financial_reports", "pub-board"]]);
    state.failIndex = true;
    expect((await patch("pub-owners", { title: "Renamed" })).report.title).toBe("Renamed");
    expect((await upload({ publish: "true" })).report.status).toBe("published");
  });

  it("a typed month's statement: the Treasurer or an admin opens it, the board alone is told, and the month keeps its status and dates", async () => {
    state.db.month_totals = [{ id: "mt", organization: ORG, month: "2027-05", statement: "pub-board" }];
    state.indexed = [];
    state.who = "docs";
    expect(await status(patch("pub-board", { audience: "owners" }))).toBe(403);
    state.who = "admin";
    for (const change of [{ status: "withdrawn", reason: "x" }, { report_type: "budget" }, { period_end: "2027-06-30" }]) {
      await expect(patch("pub-board", change)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("May 2027") });
    }
    await patch("pub-board", { audience: "owners" });
    expect(state.ledger.map((e: any) => [e.event_type, e.visibility])).toEqual([["month_statement_access_changed", "board"]]);
    expect(state.indexed).toEqual([]);
  });

  it("a withdrawn report no longer changes", async () => {
    expect(await status(patch("withdrawn", { title: "x" }))).toBe(409);
  });

  it("a stored false does not turn reports off", async () => {
    state.db.hoa_organizations[0].modules = { financial_reports: false };
    expect(await status(patch("draft", { title: "x" }))).toBe(200);
  });
});

describe("DELETE: drafts only", () => {
  it("a draft goes, with its file; the bytes come back", async () => {
    expect(await del("draft")).toEqual({ deleted: true });
    expect(state.db.hoa_financial_reports.some((r: any) => r.id === "draft")).toBe(false);
    expect(state.db.directus_files.some((f: any) => f.id === "file-draft")).toBe(false);
    expect(state.storage).toBe(-1234);
  });

  it("published and withdrawn reports stay on record", async () => {
    for (const id of ["pub-owners", "withdrawn"]) expect(await status(del(id))).toBe(409);
  });

  it("a non-admin deletes only the draft they uploaded", async () => {
    as("board2");
    expect(await status(del("draft"))).toBe(403);
    as("board");
    expect(await status(del("draft"))).toBe(200);
  });

  it("members and other communities' reports are refused", async () => {
    as("owner");
    expect(await status(del("draft"))).toBe(403);
    as("admin");
    expect(await status(del("theirs"))).toBe(404);
  });
});

describe("GET: records on file (docs/plan-missing-statements.md)", () => {
  it("a writer gets gaps, drafts waiting and funds without an opening balance; an owner gets none", async () => {
    state.db.hoa_financial_reports.push(report("jan", { report_type: "bank_statement", period_start: "2020-01-01", period_end: "2020-03-31" }));
    state.db.finance_funds = [
      { id: "f1", organization: ORG, name: "Reserve", kind: "reserve", status: "active", opening_balance: null, opening_balance_date: null },
      { id: "f2", organization: ORG, name: "Operating", kind: "operating", status: "active", opening_balance: 0, opening_balance_date: "2020-01-01" },
    ];
    const r = await list();
    expect(r.records.gaps.length).toBe(1);
    expect(r.records.gaps[0].from).toBe("2020-04");
    expect(r.records.fundsMissingOpening).toEqual([{ id: "f1", name: "Reserve" }]);
    expect(r.records.hasStatements).toBe(true);
    as("owner");
    expect((await list()).records).toBeUndefined();
  });

  it("drafts only: no statement is published, so it says so and counts the drafts", async () => {
    state.db.hoa_financial_reports.find((x: any) => x.id === "pub-board").status = "withdrawn";
    state.db.hoa_financial_reports.push(report("d1", { report_type: "bank_statement", status: "draft", period_start: "2020-01-01", period_end: "2020-03-31" }));
    const r = await list();
    expect(r.records).toMatchObject({ hasStatements: false, gaps: [], draftsWaiting: 1 });
  });
});
