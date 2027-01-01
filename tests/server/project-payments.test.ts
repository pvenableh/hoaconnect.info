/**
 * Connecting past bank payments to a project (core/server/utils/project-payments.ts)
 * against the in-memory Directus. Ann is the Treasurer, Bob an owner. Made-up data.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (c: string, f: readonly string[]) => (state.notReady && c === "project_payments" ? [] : [...f]) };
});

const P = { roof: uuid(7001), lobby: uuid(7002), theirs: uuid(7003) };
const STEP = { roof: uuid(7101), lobby: uuid(7102) };
const row = (id: string, date: string, amount: number, name: string, over: Record<string, unknown> = {}) => ({
  id, organization: ORG, source: "upload", date, amount, name, merchant: null, pending: false, removed_at: null, vendor: null, ...over,
});

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, books_start_date: "2026-01-01", fiscal_year_start_month: 1, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track", funds: true } } : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    hoa_projects: [{ id: P.roof, organization: ORG }, { id: P.lobby, organization: ORG }, { id: P.theirs, organization: OTHER }],
    hoa_project_events: [{ id: STEP.roof, project: P.roof }, { id: STEP.lobby, project: P.lobby }],
    hoa_projects_vendors: [{ id: 1, hoa_projects_id: P.roof, hoa_vendors_id: "roofer" }],
    hoa_vendors: [{ id: "roofer", organization: ORG, name: "Sam", company: "Acme Roofing" }],
    bank_transactions: [
      row("first", "2023-01-26", -97314, "WITHDRAWAL"),
      row("second", "2023-05-25", -400, "WITHDRAWAL 2"),
      row("power", "2024-02-01", -80, "POWER CO"),
      row("in", "2023-02-01", 500, "DEPOSIT"),
      row("live", "2026-02-01", -9, "LIVE", { source: "plaid" }),
      row("far", "2023-01-05", -1, "ELSEWHERE", { organization: OTHER }),
    ],
    bank_row_lines: [{ id: "l1", organization: ORG, row: "first", vendor: "roofer" }],
    project_payments: [],
    past_years: [], past_helpers: [], quickbooks_links: [],
  };
}

const state: { who: Who; db: Db; notReady: boolean } = { who: PERSONAS.board, db: db(), notReady: false };
let mayWrite = true;
const ROUTES = {} as Record<"list" | "add" | "drop", (e: any) => Promise<any>>;
const list = (q = "", project = P.roof) => ROUTES.list(ev({ params: { id: project }, query: { orgId: ORG, q } }));
const add = (body: Record<string, unknown>, project = P.roof) => ROUTES.add(ev({ params: { id: project }, body: { orgId: ORG, ...body } }));
const drop = (paymentId: string, project = P.roof) => ROUTES.drop(ev({ params: { id: project, paymentId }, query: { orgId: ORG } }));

beforeAll(async () => {
  stubGlobals(state);
  stubMoney();
  vi.stubGlobal("getProjectMeta", async (id: string) => ({ id, organization: id === P.theirs ? OTHER : ORG, team: null }));
  vi.stubGlobal("requireProjectsWrite", async () => {
    if (!mayWrite) throw Object.assign(new Error("no"), { statusCode: 403 });
    return { userId: state.who.userId };
  });
  ROUTES.list = (await import("#core/server/api/org/projects/[id]/payments/index.get")).default as any;
  ROUTES.add = (await import("#core/server/api/org/projects/[id]/payments/index.post")).default as any;
  ROUTES.drop = (await import("#core/server/api/org/projects/[id]/payments/[paymentId].delete")).default as any;
});
beforeEach(() => {
  state.db = db();
  state.who = { ...PERSONAS.board, office: "treasurer" } as Who;
  state.notReady = false;
  mayWrite = true;
});

describe("the choices", () => {
  it("are this community's past money out, the project's vendor first", async () => {
    const { choices, more } = await list();
    expect(choices.map((c: any) => [c.rowId, c.suggested])).toEqual([["first", true], ["power", false], ["second", false]]);
    expect(choices[0]).toMatchObject({ vendor: "Acme Roofing", left: 97314, total: 97314 });
    expect(more).toBe(0);
    expect((await list("acme 97,314")).choices.map((c: any) => c.rowId)).toEqual(["first"]);
  });
});

describe("connecting", () => {
  it("splits one payment in two, and never counts more than it was", async () => {
    const { payment } = await add({ rowId: "first", label: " Roof  contract ", amount: 68064, stepId: STEP.roof });
    expect(payment).toMatchObject({ date: "2023-01-26", amount: 68064, label: "Roof contract", stepId: STEP.roof });
    await expect(add({ rowId: "first", label: "A/C", amount: 29250.01 }, P.lobby)).rejects.toMatchObject({ statusCode: 409 });
    expect((await add({ rowId: "first", label: "A/C" })).payment.amount).toBe(29250);
    await expect(add({ rowId: "first", label: "More" })).rejects.toMatchObject({ statusCode: 409 });
    expect((await list()).choices.map((c: any) => c.rowId)).not.toContain("first");
    expect(state.db.project_payments).toHaveLength(2);
    expect(state.db.project_payments![0]).toMatchObject({ organization: ORG, project: P.roof, row: "first" });
  });

  it("refuses money in, a current row, another community's row, a step of another project, and a blank reason", async () => {
    for (const rowId of ["in", "live", "far", "nope"]) await expect(add({ rowId, label: "X" })).rejects.toMatchObject({ statusCode: 404 });
    await expect(add({ rowId: "first", label: "X", stepId: STEP.lobby })).rejects.toMatchObject({ statusCode: 404 });
    await expect(add({ rowId: "first", label: "  " })).rejects.toMatchObject({ statusCode: 400 });
    await expect(add({ rowId: "first", label: "X", amount: -5 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(add({ rowId: "first", label: "X" }, P.theirs)).rejects.toMatchObject({ statusCode: 404 });
    expect(state.db.project_payments).toEqual([]);
  });

  it("takes both rights: the project's and Past Years'", async () => {
    mayWrite = false;
    await expect(list()).rejects.toMatchObject({ statusCode: 403 });
    mayWrite = true;
    state.who = PERSONAS.owner;
    await expect(list()).rejects.toMatchObject({ statusCode: 403 });
    await expect(add({ rowId: "first", label: "X" })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("says so before the schema is there", async () => {
    state.notReady = true;
    await expect(list()).rejects.toMatchObject({ statusCode: 409 });
  });
});

it("takes a payment off its own project only, and leaves the bank row", async () => {
  const { payment } = await add({ rowId: "second", label: "Lien fee" });
  await expect(drop(payment.id, P.lobby)).rejects.toMatchObject({ statusCode: 404 });
  await drop(payment.id);
  expect(state.db.project_payments).toEqual([]);
  expect(state.db.bank_transactions!.some((r) => r.id === "second")).toBe(true);
});

describe("whether a payment has an invoice or receipt", () => {
  it("asks for invoices and receipts only, and knows unread from none", async () => {
    const { paperedRows, paperedRowsSpec, projectPaymentOut } = await import("#core/server/utils/project-payments");
    expect(paperedRowsSpec(ORG).filter).toMatchObject({ organization: { _eq: ORG }, document: { kind: { _in: ["invoice", "receipt"] } } });
    const p = { id: "x", paid_on: "2023-06-21", amount: "400", label: "Lien fee", row: "second" };
    expect(projectPaymentOut(p, paperedRows([{ row: "first" }])).hasPaper).toBe(false);
    expect(projectPaymentOut(p, paperedRows([{ row: { id: "second" } }])).hasPaper).toBe(true);
    expect(projectPaymentOut(p, paperedRows(undefined)).hasPaper).toBeNull();
  });
});

describe("the vendor a payment is labelled with", () => {
  it("is the row's one vendor, and nobody when the row is split between two", async () => {
    const { rowVendors, rowVendorsSpec, projectPaymentOut } = await import("#core/server/utils/project-payments");
    const of = rowVendors([{ row: "a", vendor: "v1" }, { row: "a", vendor: "v1" }, { row: "b", vendor: "v1" }, { row: "b", vendor: "v2" }]);
    const p = (row: string) => projectPaymentOut({ id: row, paid_on: "2023-01-01", amount: 1, label: "x", row }, null, of).vendorId;
    expect([p("a"), p("b"), p("c")]).toEqual(["v1", null, null]);
    expect(rowVendorsSpec(ORG).filter).toMatchObject({ organization: { _eq: ORG }, confirmed_by: { _nnull: true } });
  });
});
