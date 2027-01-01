/**
 * Files on past payments, the routes (docs/spec-transaction-files.md). January
 * 2026 is shared with owners, February is not. Ann is the Treasurer, Bob an
 * owner, Di a director, Cy a past books helper. Made-up data.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (c: string, f: readonly string[]) => (state.notReady && c.startsWith("transaction_file") ? [] : [...f]) };
});
const streamed = vi.fn(async (_e: unknown, file: any) => ({ streamed: file.id, name: file.filename_download }));
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: streamed }));
vi.mock("#core/server/utils/file-tone", () => ({ writeFileTone: async () => undefined }));

const CY = { userId: uuid(8), memberId: uuid(18) };
const TEN = { userId: uuid(460), memberId: uuid(560) };
const WHO = {
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  bob: PERSONAS.owner,
  cy: CY as Who,
  tenant: TEN as Who,
};
const row = (id: string, date: string, amount: number, name: string, over: Record<string, unknown> = {}) => ({
  id, organization: ORG, account: "chk", source: "upload", date, amount, name, merchant: null, pending: false, removed_at: null, match_kind: "none", unit: null, ...over,
});
const line = (r: string, amount: number, over: Record<string, unknown> = {}) => ({
  id: `l-${r}`, organization: ORG, row: r, amount, kind: "expense", category: "maintenance", unit: null, fund: null, vendor: "v1", confirmed_by: ID.userAnn, ...over,
});

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG
        ? { ...o, books_start_date: "2027-01-01", fiscal_year_start_month: 1, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track", funds: true }, owners_see_finances: true, owners_see_vendors: false }
        : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m.id === ID.memberBob ? { ...m, member_type: "owner", status: "active" } : m)),
      { id: CY.memberId, organization: ORG, user: CY.userId, first_name: "Cy", last_name: "Cole", status: "active" },
      { id: TEN.memberId, organization: ORG, user: TEN.userId, first_name: "Tia", last_name: "Nant", status: "active", member_type: "tenant" },
    ],
    hoa_member_units: [
      { id: uuid(921), member_id: ID.memberBob, unit_id: uuid(901), start_date: "2020-01-01", end_date: null, member_type: "owner", status: "published" },
      { id: uuid(922), member_id: TEN.memberId, unit_id: uuid(901), start_date: "2020-01-01", end_date: null, member_type: "tenant", status: "published" },
    ],
    hoa_units: [],
    hoa_vendors: [{ id: "v1", organization: ORG, name: "Pat", company: "Acme Plumbing" }],
    finance_funds: [
      { id: "op", organization: ORG, name: "Operating", kind: "operating", owner_visible: true },
      { id: "hid", organization: ORG, name: "Quiet", kind: "reserve", owner_visible: false },
    ],
    books_openings: [],
    bank_accounts: [{ id: "chk", organization: ORG, name: "Checking", mask: "1", fund: null }],
    bank_transactions: [
      row("jan", "2026-01-05", -250, "ACME PLUMBING WEB ID 99"),
      row("jan2", "2026-01-20", -80, "ACME PLUMBING"),
      row("feb", "2026-02-05", -300, "ACME PLUMBING"),
      row("law", "2026-01-09", -900, "LAW OFFICE"),
      row("quiet", "2026-01-11", -40, "ACME PLUMBING"),
      row("live", "2027-02-01", -1, "LIVE", { source: "plaid" }),
      row("gone", "2026-01-06", -1, "GONE", { removed_at: "2026-09-01" }),
      row("far", "2026-01-05", -1, "ELSEWHERE", { organization: OTHER }),
    ],
    bank_row_lines: [line("jan", -250), line("jan2", -80), line("feb", -300), line("law", -900, { category: "professional" }), line("quiet", -40, { fund: "hid" })],
    past_years: [{ id: "py26", organization: ORG, year: 2026, source: "statements", state: "closed", shared_at: "2026-12-01T00:00:00Z", unshared_at: null, shared_through: "2026-01" }],
    past_helpers: [{ id: "g1", organization: ORG, member: CY.memberId, user: CY.userId, level: "suggest", expires_at: null, revoked_at: null }],
    past_row_notes: [],
    transaction_files: [],
    transaction_file_rows: [],
    quickbooks_links: [],
  };
}

const state: { who: Who; db: Db; notReady: boolean } = { who: WHO.ann, db: db(), notReady: false };
const used = { bytes: 0 };
const h: Record<string, (e: any) => Promise<any>> = {};
const PB = "#core/server/api/org/past-books/files";
const ROUTES = {
  list: `${PB}/index.get`, attach: `${PB}/index.post`, change: `${PB}/[id].patch`, add: `${PB}/[id]/rows.post`, remove: `${PB}/[id]/remove.post`, open: `${PB}/[id]/file.get`,
  owners: "#core/server/api/org/money/payment-files/index.get", ownersOpen: "#core/server/api/org/money/payment-files/[id].get",
};
const PDF = Buffer.from("%PDF-1.4 made up");

const as = (who: Who) => (state.who = who);
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }) as any, (e) => ({ status: e.statusCode, reason: e.data?.reason }));
const attach = (rowIds: string[], kind = "invoice", over: Record<string, string> = {}, data: Buffer = PDF) =>
  h.attach!({
    ...ev(),
    __parts: [
      ...Object.entries({ orgId: ORG, kind, rowIds: JSON.stringify(rowIds), ...over }).map(([name, v]) => ({ name, data: Buffer.from(v) })),
      { name: "file", filename: "Jane Smith bill.pdf", type: "application/pdf", data },
    ],
  });
const act = (name: string, id: string, body: Record<string, unknown>) => h[name]!(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const list = () => h.list!(ev({ query: { orgId: ORG } }));
const owners = (year = "2026") => h.owners!(ev({ query: { orgId: ORG, year } }));
const ownersOpen = (id: string) => h.ownersOpen!(ev({ params: { id }, query: { orgId: ORG } }));
const stored = () => state.db.directus_files!.filter((f) => f.description === "record-transaction-file");

beforeAll(async () => {
  stubGlobals(state);
  await stubMoney(state);
  for (const [k, v] of Object.entries(await import("#core/server/utils/addons"))) vi.stubGlobal(k, v);
  vi.stubGlobal("loadFeatureOrg", async (id: string) => state.db.hoa_organizations!.find((o) => o.id === id) ?? {});
  vi.stubGlobal("readMultipartFormData", async (e: any) => e?.__parts);
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async (_o: string, n: number) => void (used.bytes += n));
  for (const [name, path] of Object.entries(ROUTES)) h[name] = (await import(/* @vite-ignore */ path)).default;
});
beforeEach(() => {
  state.db = db();
  state.notReady = false;
  used.bytes = 0;
  streamed.mockClear();
  as(WHO.ann);
});

describe("attaching", () => {
  it("stores a marked file on each payment, counted, in a closed year", async () => {
    const { file } = await attach(["jan", "jan2"]);
    expect(file).toMatchObject({ kind: "invoice", ownersSee: true, rowIds: ["jan", "jan2"], image: false });
    expect(stored()).toHaveLength(1);
    expect(used.bytes).toBe(PDF.length);
    expect(state.db.transaction_file_rows![0]).toMatchObject({ organization: ORG, row: "jan", row_text: "2026-01-05 · ACME PLUMBING WEB ID 99 · -250.00" });
    expect((await list()).files).toHaveLength(1);
  });

  it("starts a check image and a lawyer's bill board only, unless told otherwise", async () => {
    expect((await attach(["jan"], "check")).file.ownersSee).toBe(false);
    expect((await attach(["law"])).file.ownersSee).toBe(false);
    expect((await attach(["law"], "invoice", { ownersSee: "1" })).file.ownersSee).toBe(true);
  });

  it("refuses a live row, a removed one, another community's and a file that is not a picture or a PDF, storing nothing", async () => {
    expect(await refused(attach(["live"]))).toMatchObject({ status: 409, reason: "after_start" });
    expect(await refused(attach(["gone"]))).toMatchObject({ status: 404 });
    expect(await refused(attach(["jan", "far"]))).toMatchObject({ status: 404 });
    expect(await refused(attach(["jan"], "invoice", {}, Buffer.from("<html>")))).toMatchObject({ status: 400 });
    expect(stored()).toHaveLength(0);
    expect(used.bytes).toBe(0);
  });

  it("is for whoever labels: not an owner, nor a past books helper, who reads none either", async () => {
    const { file } = await attach(["jan"]);
    for (const who of [WHO.bob, WHO.cy]) {
      as(who);
      expect(await refused(attach(["jan"]))).toMatchObject({ status: 403 });
      expect(await refused(list())).toMatchObject({ status: 403 });
      expect(await refused(h.open!(ev({ params: { id: file.id }, query: { orgId: ORG } })))).toMatchObject({ status: 403 });
      expect(await refused(act("change", file.id, { ownersSee: true }))).toMatchObject({ status: 403 });
      expect(await refused(act("remove", file.id, { rowId: "jan" }))).toMatchObject({ status: 403 });
    }
  });

  it("waits for its schema", async () => {
    state.notReady = true;
    expect(await list()).toMatchObject({ ready: false, canAttach: false, files: [] });
    expect(await refused(attach(["jan"]))).toMatchObject({ status: 409, reason: "not_ready" });
    expect(await owners()).toEqual({ payments: [] });
  });
});

describe("changing", () => {
  it("turns the switch off when it is called a check, and back on only when asked", async () => {
    const { file } = await attach(["jan"]);
    expect((await act("change", file.id, { kind: "check" })).file).toMatchObject({ kind: "check", ownersSee: false });
    expect((await act("change", file.id, { kind: "invoice" })).file.ownersSee).toBe(false);
    expect((await act("change", file.id, { ownersSee: true })).file.ownersSee).toBe(true);
    expect(state.db.transaction_files![0]).toMatchObject({ owners_see_by: ID.userAnn });
  });

  it("hides a file put on a payment where it would start hidden", async () => {
    const { file } = await attach(["jan"]);
    expect((await act("add", file.id, { rowId: "jan2" })).file).toMatchObject({ ownersSee: true, rowIds: ["jan", "jan2"] });
    expect((await act("add", file.id, { rowId: "law" })).file).toMatchObject({ ownersSee: false, rowIds: ["jan", "jan2", "law"] });
  });

  it("deletes the file only when it leaves its last payment, and gives the space back", async () => {
    const { file } = await attach(["jan", "jan2"]);
    stored()[0]!.filesize = PDF.length;
    expect((await act("remove", file.id, { rowId: "jan" })).file.rowIds).toEqual(["jan2"]);
    expect(stored()).toHaveLength(1);
    expect(await act("remove", file.id, { rowId: "jan2" })).toEqual({ file: null });
    expect(stored()).toHaveLength(0);
    expect(state.db.transaction_files).toEqual([]);
    expect(used.bytes).toBe(0);
  });
});

describe("what an owner gets", () => {
  it("is a shared month's payment in plain words: no bank text, file name or hidden vendor", async () => {
    const { file } = await attach(["jan"]);
    as(WHO.bob);
    const got = await owners();
    expect(got.payments).toEqual([{ id: "jan", date: "2026-01-05", amount: -250, words: "Repairs and maintenance", vendor: null, fundIds: ["op"], files: [{ id: file.id, label: "Invoice" }] }]);
    expect(await ownersOpen(file.id)).toMatchObject({ name: "Invoice.pdf" });
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.owners_see_vendors = true;
    expect((await owners()).payments[0].vendor).toBe("Acme Plumbing");
  });

  it("is nothing switched off, in a month not shared, in a hidden fund, or partly in either", async () => {
    const ids = [
      (await attach(["jan"], "check")).file.id,
      (await attach(["feb"])).file.id,
      (await attach(["jan", "feb"])).file.id,
      (await attach(["quiet"])).file.id,
    ];
    as(WHO.bob);
    expect((await owners()).payments).toEqual([]);
    for (const id of ids) expect(await refused(ownersOpen(id))).toMatchObject({ status: 404 });
    expect(streamed).not.toHaveBeenCalled();
  });

  it("stops when the year is no longer shared, or Finances is the board's only", async () => {
    const { file } = await attach(["jan"]);
    state.db.past_years![0]!.unshared_at = "2026-12-05T00:00:00Z";
    as(WHO.bob);
    expect((await owners()).payments).toEqual([]);
    expect(await refused(ownersOpen(file.id))).toMatchObject({ status: 404 });
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.owners_see_finances = false;
    expect(await refused(owners())).toMatchObject({ status: 403 });
    expect(await refused(ownersOpen(file.id))).toMatchObject({ status: 403 });
  });

  it("is gone with the community's finance switched off", async () => {
    const { file } = await attach(["jan"]);
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules = { board: true, finance_level: "track", expenses: false, financial_reports: false };
    as(WHO.bob);
    expect(await refused(owners())).toMatchObject({ status: 404 });
    expect(await refused(ownersOpen(file.id))).toMatchObject({ status: 404 });
  });

  it("is refused to a tenant", async () => {
    const { file } = await attach(["jan"]);
    as(WHO.tenant);
    expect(await refused(owners())).toMatchObject({ status: 403 });
    expect(await refused(ownersOpen(file.id))).toMatchObject({ status: 403 });
  });

  it("shows the board the same list, marking what is not shared yet", async () => {
    await attach(["jan"]);
    await attach(["feb"]);
    await attach(["jan2"], "check");
    expect((await owners()).payments.map((p: any) => [p.id, !!p.waiting])).toEqual([["feb", true], ["jan", false]]);
  });
});
