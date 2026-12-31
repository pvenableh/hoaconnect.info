/**
 * What protects a shared month (docs/spec-finance-year-parts.md §4.2, §8 test
 * 8): every write that would change one is refused, and the same write in the
 * month after it goes through. 2027 is shared through February. Made-up data.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { stubMoney } from "./__fixtures__/money-env";
import { addRows, sharedMonthsDb, shareThrough, TODAY, type PastRow } from "./__fixtures__/shared-months-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});
vi.mock("#core/server/utils/payee-classify", () => ({ classifyAfterImport: () => undefined }));

const ANN = { ...PERSONAS.board, office: "treasurer" } as Who;
const BOB = PERSONAS.owner;
const state: { who: Who; db: Db } = { who: ANN, db: sharedMonthsDb() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};
const PB = "#core/server/api/org/past-books";
const ROUTES = {
  set: `${PB}/rows/[id]/lines.put`,
  clear: `${PB}/rows/[id]/lines.delete`,
  notOurs: `${PB}/rows/[id]/ignore.post`,
  confirm: `${PB}/rows/[id]/confirm.post`,
  suggest: `${PB}/rows/[id]/suggest.post`,
  bulk: `${PB}/lines/bulk.post`,
  upload: `${PB}/imports/index.post`,
  remove: `${PB}/imports/[id].delete`,
  join: `${PB}/accounts/[id]/same-as.post`,
  rates: `${PB}/rates/index.get`,
  saveRates: `${PB}/rates/index.put`,
  inputs: `${PB}/years/[year]/index.put`,
  year: `${PB}/years/[year]/index.get`,
  start: "#core/server/api/org/money/opening/index.put",
};
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, message: e.message }));
const FEB = "February 2027 is shared with owners, so it is read only. Shorten the sharing to change it.";
const LOCKED = { status: 409, reason: "month_shared", message: FEB };
const linesOf = (row: string) => state.db.bank_row_lines!.filter((l) => l.row === row);
const bill = (amount: number) => ({ amount, kind: "expense", fund: "f-op", category: "insurance" });
/** Refused in February with nothing written, then done in March. */
async function lockedThenOpen(write: (month: "feb" | "mar") => Promise<any>, want: Record<string, unknown> = LOCKED) {
  const before = JSON.stringify(state.db);
  expect(await refused(write("feb"))).toMatchObject(want);
  expect(JSON.stringify(state.db)).toBe(before);
  return write("mar");
}

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  for (const [k, v] of Object.entries(await import("#core/server/utils/funds"))) vi.stubGlobal(k, v);
  for (const [k, v] of Object.entries(await import("#core/server/utils/addons"))) vi.stubGlobal(k, v);
  vi.stubGlobal("useRuntimeConfig", () => ({ public: {} }));
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("loadFeatureOrg", async (orgId: string) => state.db.hoa_organizations!.find((o) => o.id === orgId) ?? {});
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__parts);
  vi.stubGlobal("ensureOrgStorage", async () => ({ rootId: "root", map: { "records/financial-reports": "folder" } }));
  for (const k of ["enforceStorageLimit", "removeItemChunks", "addOrgStorageUsage"]) vi.stubGlobal(k, async () => undefined);
  for (const [name, path] of Object.entries(ROUTES)) h[name] = (await import(/* @vite-ignore */ path)).default;
});
beforeEach(() => {
  state.db = sharedMonthsDb();
  shareThrough(state.db, "2027-02");
  state.who = ANN;
  fake.reset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
});
afterEach(() => vi.useRealTimers());

const plain = (month: string, id = `${month}-new`): PastRow => ({ id, date: month === "feb" ? "2027-02-20" : "2027-03-20", amount: -20 });
const body = (extra: Record<string, unknown> = {}) => ({ body: { orgId: ORG, ...extra } });

describe("8. labels", () => {
  // February's row is labelled already; March's is not.
  beforeEach(() => addRows(state.db, { ...plain("feb"), line: { kind: "expense", category: "insurance" } }, plain("mar")));

  it("label", async () => {
    await lockedThenOpen((m) => h.set!(ev({ params: { id: `${m}-new` }, ...body({ lines: [bill(-20)] }) })));
    expect(linesOf("mar-new")).toHaveLength(1);
  });
  it("label again", async () => {
    await lockedThenOpen((m) => h.set!(ev({ params: { id: `${m}-out` }, ...body({ lines: [bill(m === "feb" ? -802.02 : -644.44)] }) })));
    expect(linesOf("mar-out")).toMatchObject([{ category: "insurance" }]);
  });
  it("bulk label: one row in a shared month stops the lot", async () => {
    await lockedThenOpen((m) => h.bulk!(ev(body({ rows: [{ rowId: "mar-new", lines: [bill(-20)] }, ...(m === "feb" ? [{ rowId: "feb-new", lines: [bill(-20)] }] : [])] }))));
    expect(linesOf("mar-new")).toHaveLength(1);
  });
  it("Not ours", async () => {
    await lockedThenOpen((m) => h.notOurs!(ev({ params: { id: `${m}-new` }, ...body({ note: "Wrong bank" }) })));
    expect(linesOf("mar-new")).toMatchObject([{ kind: "not_ours" }]);
  });
  it("clear labels", async () => {
    await lockedThenOpen((m) => h.clear!(ev({ params: { id: `${m}-out` }, query: { orgId: ORG }, ...body() })));
    expect(linesOf("mar-out")).toEqual([]);
  });
  it("a helper suggests nothing in a shared month; the board may confirm one made before it was shared", async () => {
    state.db.bank_row_lines = state.db.bank_row_lines!.filter((l) => l.row !== "feb-new");
    state.db.past_helpers = [{ id: "g1", organization: ORG, member: ID.memberBob, user: ID.userBob, level: "suggest", expires_at: "2027-12-01T00:00:00Z", revoked_at: null, granted_by: ID.userAnn, date_created: "2027-04-01T00:00:00Z" }];
    state.who = BOB;
    await lockedThenOpen((m) => h.suggest!(ev({ params: { id: `${m}-new` }, ...body({ lines: [bill(-20)] }) })));
    // The same suggestion on a February row, from before February was shared: confirming it is that row's one label.
    state.db.bank_row_lines!.push({ ...linesOf("mar-new")[0]!, id: "l-feb-sugg", row: "feb-new" });
    state.who = ANN;
    for (const m of ["feb", "mar"]) await h.confirm!(ev({ params: { id: `${m}-new` }, ...body({ lineIds: linesOf(`${m}-new`).map((l) => l.id) }) }));
    expect([linesOf("feb-new")[0]!.confirmed_by, linesOf("mar-new")[0]!.confirmed_by]).toEqual([ANN.userId, ANN.userId]);
  });
  it("reads the lock before the closed year: reopening alone would not open it", async () => {
    state.db.past_years!.find((y) => y.id === "py27")!.state = "closed";
    expect(await refused(h.clear!(ev({ params: { id: "feb-out" }, query: { orgId: ORG }, ...body() })))).toMatchObject(LOCKED);
    expect(await refused(h.clear!(ev({ params: { id: "mar-out" }, query: { orgId: ORG }, ...body() })))).toMatchObject({ status: 409, reason: "year_closed" });
  });
  it("taken back, it can be labelled again", async () => {
    state.db.past_years!.find((y) => y.id === "py27")!.unshared_at = "2027-04-20T00:00:00Z";
    await h.set!(ev({ params: { id: "feb-new" }, ...body({ lines: [bill(-20)] }) }));
    expect(linesOf("feb-new")).toHaveLength(1);
  });

  it("the other side of a transfer keeps its label in a shared month, and is cleared in the next", async () => {
    const move = (id: string, date: string, amount: number, account: string, other: string): PastRow => ({ id, date, amount, account, line: { kind: "transfer", other_row: other } });
    addRows(state.db, move("t1", "2027-03-01", -50, "chk", "t2"), move("t2", "2027-02-28", 50, "sav", "t1"), move("t3", "2027-03-01", -60, "chk", "t4"), move("t4", "2027-03-02", 60, "sav", "t3"));
    await h.clear!(ev({ params: { id: "t1" }, query: { orgId: ORG }, ...body() }));
    expect([linesOf("t1").length, linesOf("t2").length]).toEqual([0, 1]);
    await h.clear!(ev({ params: { id: "t3" }, query: { orgId: ORG }, ...body() }));
    expect([linesOf("t3").length, linesOf("t4").length]).toEqual([0, 0]);
  });
  it("labelling one side of a transfer labels a blank side in a shared month, and leaves a labelled one as it was", async () => {
    addRows(state.db, { id: "t1", date: "2027-03-01", amount: -50 }, { id: "t2", date: "2027-02-28", amount: 50, account: "sav", line: { kind: "other_income", category: "other_income" } }, { id: "t3", date: "2027-03-01", amount: -60 }, { id: "t4", date: "2027-02-27", amount: 60, account: "sav" });
    const link = (id: string, other: string, amount: number) => refused(h.set!(ev({ params: { id }, ...body({ lines: [{ amount, kind: "transfer", otherRow: other }] }) })));
    await link("t1", "t2", -50);
    expect(linesOf("t2")).toMatchObject([{ kind: "other_income" }]);
    expect(await link("t3", "t4", -60)).toHaveProperty("ok");
    expect(linesOf("t4")).toMatchObject([{ kind: "transfer", other_row: "t3" }]);
  });

  it("the year answers its locked months, January among them", async () => {
    expect(await h.year!(ev({ params: { year: "2027" }, query: { orgId: ORG } }))).toMatchObject({ sharedThrough: "2027-02", lockedMonths: ["2027-01", "2027-02"] });
  });
});

describe("8. statements and accounts", () => {
  const MAP = { date: "Date", dateFormat: "MM/DD/YYYY", description: "Description", amount: "Amount", balance: "Balance" };
  /** A statement of the savings account: rows [MM/DD, dollars]. */
  const upload = (...rows: Array<[string, number]>) => {
    let held = 100;
    const text = ["Date,Description,Amount,Balance", ...rows.map(([d, a]) => `${d}/2027,DEPOSIT ${d},${a.toFixed(2)},${(held += a).toFixed(2)}`)].join("\n");
    const parts = Object.entries({ orgId: ORG, accountId: "sav", clientKey: crypto.randomUUID(), columnMap: JSON.stringify(MAP) }).map(([name, v]) => ({ name, data: Buffer.from(v) }));
    return h.upload!({ __parts: [...parts, { name: "file", filename: "s.csv", type: "text/csv", data: Buffer.from(text) }] } as any);
  };
  const saved = () => state.db.bank_transactions!.filter((r) => r.account === "sav").map((r) => r.date);

  it("an upload with a new row in a shared month is refused; one for the month after is kept", async () => {
    await lockedThenOpen((m) => upload(m === "feb" ? ["02/10", 5] : ["03/10", 5]));
    expect(saved()).toEqual(["2027-03-10"]);
  });
  it("rows already stored do not count: a January to March download still loads", async () => {
    addRows(state.db, { id: "s1", date: "2027-01-10", amount: 5, account: "sav", extra: { name: "DEPOSIT 01/10" } }, { id: "s2", date: "2027-02-10", amount: 6, account: "sav", extra: { name: "DEPOSIT 02/10" } });
    expect(await refused(upload(["01/10", 5], ["02/10", 6], ["03/10", 7]))).toHaveProperty("ok");
    expect(saved().sort()).toEqual(["2027-01-10", "2027-02-10", "2027-03-10"]);
  });
  it("a month before the first with records is locked too", async () => {
    state.db.bank_transactions = state.db.bank_transactions!.filter((r) => !r.date.startsWith("2027-01"));
    expect(await refused(upload(["01/10", 5]))).toMatchObject({ status: 409, reason: "month_shared" });
  });

  it("a statement with any row in a shared month, labelled or not, is not removed", async () => {
    state.db.bank_statement_imports!.push({ id: "sf", organization: ORG, account: "sav", state: "imported" }, { id: "sm", organization: ORG, account: "sav", state: "imported" });
    addRows(state.db, { ...plain("feb"), account: "sav", extra: { statement_import: "sf" } }, { ...plain("mar"), account: "sav", extra: { statement_import: "sm" } });
    await lockedThenOpen((m) => h.remove!(ev({ params: { id: m === "feb" ? "sf" : "sm" }, query: { orgId: ORG }, ...body() })));
    expect(state.db.bank_transactions!.some((r) => r.id === "mar-new" && !r.removed_at)).toBe(false);
  });

  it("joining two accounts changes no figure, so a shared month does not stop it", async () => {
    Object.assign(state.db.bank_accounts!.find((a) => a.id === "sav")!, { mask: "5129" });
    Object.assign(state.db.bank_accounts!.find((a) => a.id === "chk")!, { connection: "c1", external_id: "plaid", status: "active" });
    addRows(state.db, { ...plain("feb", "up-feb"), account: "sav" }, { ...plain("feb", "feed-feb"), extra: { source: "plaid" } });
    expect(await refused(h.join!(ev({ params: { id: "sav" }, ...body({ accountId: "chk" }) })))).toHaveProperty("ok");
  });
});

describe("8. what a home owed", () => {
  const save = async (change: (rates: any[]) => any[]) => {
    const { rates } = await h.rates!(ev({ query: { orgId: ORG } }));
    return h.saveRates!(ev(body({ rates: change(rates) })));
  };
  const added = (rates: any[], from: string) => [...rates, { ...rates.find((r) => r.title === "Roof"), id: "new-1", title: "Pool", fromMonth: from, amount: 10 }];

  it("a rate that changes a shared month is refused, naming it; one from the month after is kept", async () => {
    await lockedThenOpen((m) => save((r) => added(r, m === "feb" ? "2027-02" : "2027-03")));
    expect(state.db.past_rates).toHaveLength(3);
  });
  it("so are a new amount, a new title and a removed rate that reach a shared month", async () => {
    const dues = (patch: Record<string, unknown>) => save((r) => r.map((x) => (x.title === "Dues" ? { ...x, ...patch } : x)));
    for (const p of [() => dues({ amount: 481 }), () => dues({ title: "Fees" }), () => save((r) => r.filter((x) => x.title !== "Dues"))]) {
      expect(await refused(p())).toMatchObject({ status: 409, reason: "month_shared", message: "January to February 2027 are shared with owners, so they are read only. Shorten the sharing to change them." });
    }
    await save((r) => r.filter((x) => x.title !== "Roof"));
    expect(state.db.past_rates!.map((r) => r.title)).toEqual(["Dues"]);
    expect((await h.rates!(ev({ query: { orgId: ORG } }))).sharedMonths).toEqual(["2027-01", "2027-02"]);
  });

  it("an amount typed by hand: a changed shared month is refused, one sent unchanged is not", async () => {
    state.db.past_years!.find((y) => y.id === "py27")!.overrides = { u1: { "2027-01": 40_000 } };
    const put = (overrides: unknown) => h.inputs!(ev({ params: { year: "2027" }, ...body({ overrides }) }));
    await lockedThenOpen((m) => put({ u1: { "2027-01": 400, [m === "feb" ? "2027-02" : "2027-03"]: 300 } }));
    expect(state.db.past_years!.find((y) => y.id === "py27")!.overrides).toEqual({ u1: { "2027-01": 40_000, "2027-03": 30_000 } });
    // Clearing them all would change January.
    expect(await refused(put(null))).toMatchObject({ status: 409, reason: "month_shared" });
  });
});

describe("8. the review and the start date", () => {
  it("the assistant is not shown rows in shared months", async () => {
    const { prepareReview, reviewSpecs } = await import("#core/server/utils/past-review");
    const { readItemsBatch } = await import("#core/server/utils/directus-graphql");
    addRows(state.db, plain("feb"), plain("mar"));
    const read = (await readItemsBatch(reviewSpecs(ORG, 2027) as any)) as Record<string, any[]>;
    const seen = JSON.stringify(prepareReview(read, 2027, undefined));
    expect(seen).toContain("mar-new");
    expect(seen).not.toContain("feb-new");
    expect(() => prepareReview(read, 2027, ["feb-new"])).toThrow(FEB);
  });

  const move = (startDate: string) => h.start!(ev(body({ startDate, statementLines: [{ label: "Checking", endingCents: 0 }], fundLines: [], fileIds: [] })));
  beforeEach(() => {
    // The books are a draft still: its start date can move.
    state.db.books_openings = [{ id: "o1", organization: ORG, state: "draft", statement_lines: [{ label: "Checking", endingCents: 0, startDate: "2027-04-01" }], fund_lines: [], files: [] }];
  });
  it("the start date does not move to or before a shared month", async () => {
    expect(await refused(move("2027-02-01"))).toMatchObject({ status: 409, message: "February 2027 is shared from Past Years. Take it back first." });
    expect(await refused(move("2027-01-01"))).toMatchObject({ status: 409, message: "January to February 2027 are shared from Past Years. Take them back first." });
    expect(await refused(move("2027-03-01"))).not.toMatchObject({ message: expect.stringContaining("shared from Past Years") });
  });
  it("moved later, a year shared whole does not gain a month: its last one is written", async () => {
    shareThrough(state.db, null);
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.books_start_date = null;
    await move("2027-05-01");
    expect(state.db.past_years!.map((y) => y.shared_through)).toEqual([null, "2027-03"]);
  });
});

describe("the fiscal year's first month decides which months a shared year holds", () => {
  it("stays put while a year is shared, and moves once none is", async () => {
    const { assertFiscalStartFree } = await import("#core/server/utils/fiscal-start-guard");
    const save = (patch: Record<string, unknown>) => refused(assertFiscalStartFree("hoa_organizations", "update", ORG, patch));
    state.db = sharedMonthsDb();
    expect(await save({ fiscal_year_start_month: 7 })).toEqual({ ok: undefined });
    shareThrough(state.db, "2027-02");
    expect(await save({ fiscal_year_start_month: 7 })).toMatchObject({ status: 409, reason: "year_shared" });
    expect(await save({ fiscal_year_start_month: 1 })).toEqual({ ok: undefined });
    expect(await save({ name: "Acme" })).toEqual({ ok: undefined });
  });
});
