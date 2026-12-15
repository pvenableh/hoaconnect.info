/**
 * /api/org/vendors (docs/plan-finance-dashboard.md §4a): the search, Add as a
 * Vendor, Merge Vendors, Vendors to tidy.
 *
 * ORG: Ada is the admin, Ann a board seat (treasurer), Bob an owner.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { buildFinances } from "#core/shared/reporting/finances";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const V = { fpl: uuid(701), fplShort: uuid(702), acme: uuid(703), theirs: uuid(704) };
const E = { a: uuid(711), b: uuid(712), c: uuid(713), typed1: uuid(714), typed2: uuid(715), draft: uuid(716) };

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_vendors: [
      { id: V.fpl, organization: ORG, company: "Florida Power & Light", category: "other", status: "active", default_category: "utilities" },
      { id: V.fplShort, organization: ORG, company: "FPL Energy", category: "other", status: "active" },
      { id: V.acme, organization: ORG, company: "Acme Roofing LLC", category: "other", status: "active" },
      { id: V.theirs, organization: OTHER, company: "Their Vendor", category: "other", status: "active" },
    ],
    payment_names: [
      { id: uuid(721), organization: ORG, vendor: V.fpl, name: "FPL", key: "fpl", end_date: null },
      { id: uuid(722), organization: ORG, vendor: V.fplShort, name: "FPL ENERGY", key: "fpl energy", end_date: null },
      { id: uuid(723), organization: ORG, vendor: V.fplShort, name: "FPL", key: "fpl", end_date: null },
    ],
    payment_expenses: [
      { id: E.a, organization: ORG, title: "Power Oct", vendor: "Florida Power & Light", vendor_ref: V.fpl, amount: 300, status: "paid", category: "utilities", paid_date: "2027-02-01", expense_date: "2027-02-01" },
      { id: E.b, organization: ORG, title: "Power Nov", vendor: "FPL Energy", vendor_ref: V.fplShort, amount: 125.5, status: "paid", category: "utilities", paid_date: "2027-03-01", expense_date: "2027-03-01" },
      { id: E.c, organization: ORG, title: "Roof", vendor: "Acme Roofing LLC", vendor_ref: V.acme, amount: 40, status: "paid", category: "maintenance", paid_date: "2027-03-02", expense_date: "2027-03-02" },
      { id: E.typed1, organization: ORG, title: "Pool", vendor: "Splash Pools", vendor_ref: null, amount: 80, status: "paid", category: "other", paid_date: "2027-03-03", expense_date: "2027-03-03" },
      { id: E.typed2, organization: ORG, title: "Pool 2", vendor: "splash pools", vendor_ref: null, amount: 20, status: "approved", category: "other", expense_date: "2027-03-04" },
      { id: E.draft, organization: ORG, title: "Draft", vendor: "Splash Pools", vendor_ref: null, amount: 5, status: "draft", category: "other" },
    ],
    bank_transactions: [
      { id: uuid(731), organization: ORG, vendor: V.fplShort, amount: "-125.50", date: "2027-03-01" },
      { id: uuid(732), organization: ORG, vendor: V.acme, amount: "-40.00", date: "2027-03-02" },
    ],
    bank_row_lines: [{ id: uuid(741), organization: ORG, vendor: V.fplShort }],
    hoa_channels: [{ id: uuid(751), organization: ORG, vendor: V.fplShort }],
    hoa_responsibility_assignees: [...(base.hoa_responsibility_assignees ?? [])],
    hoa_projects_vendors: [
      { id: uuid(761), hoa_projects_id: ID.project, hoa_vendors_id: V.fplShort },
      { id: uuid(762), hoa_projects_id: ID.project, hoa_vendors_id: V.fpl },
      { id: uuid(763), hoa_projects_id: uuid(72), hoa_vendors_id: V.fplShort },
    ],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let search: (e: any) => Promise<any>;
let add: (e: any) => Promise<any>;
let merge: (e: any) => Promise<any>;
let tidy: (e: any) => Promise<any>;
let tidyAssign: (e: any) => Promise<any>;

const as = (who: Who) => (state.who = who);
const rows = (c: string) => state.db[c]!;
const vendor = (id: string) => rows("hoa_vendors").find((v) => v.id === id)!;
const MERGE = { orgId: ORG, keep: V.fpl, drop: V.fplShort };

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireAdminAccess", async (_e: unknown, org: string) => {
    if (!(state.who.admin && org === ORG)) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: state.who.userId };
  });
  vi.stubGlobal("requireMoneyRead", async (e: any) => {
    const org = String(e.__query?.orgId ?? "");
    if (!(state.who.admin || state.who.office)) throw Object.assign(new Error("Board or admin access required"), { statusCode: 403 });
    return org;
  });
  search = (await import("#core/server/api/org/vendors/index.get")).default;
  add = (await import("#core/server/api/org/vendors/index.post")).default;
  merge = (await import("#core/server/api/org/vendors/merge.post")).default;
  tidy = (await import("#core/server/api/org/vendors/tidy.get")).default;
  tidyAssign = (await import("#core/server/api/org/vendors/tidy.post")).default;
});

beforeEach(() => {
  state.db = db();
  as(PERSONAS.admin);
  fake.reset();
  cap.ledger.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("the vendor field", () => {
  it('typing "FPL" finds Florida Power & Light by its other name, and the vendor that shares the bank wording', async () => {
    const r = await search(ev({ query: { orgId: ORG, q: "FPL" } }));
    expect(r.vendors.map((v: any) => v.label)).toEqual(["Florida Power & Light", "FPL Energy"]);
    expect(r.vendors[0]).toMatchObject({ id: V.fpl, matchedName: "FPL", default_category: "utilities" });
    expect(r.near).toEqual([]);
  });

  it("another community's vendors are never offered", async () => {
    const r = await search(ev({ query: { orgId: ORG, q: "Their" } }));
    expect(r.vendors).toEqual([]);
  });

  it("with no match offers near matches, then adds the vendor in one call, once", async () => {
    const r = await search(ev({ query: { orgId: ORG, q: "Acme Roofing" } }));
    expect(r.vendors.map((v: any) => v.id)).toEqual([V.acme]);
    const none = await search(ev({ query: { orgId: ORG, q: "Acme Rofing" } }));
    expect(none.vendors).toEqual([]);
    expect(none.near.map((v: any) => v.id)).toEqual([V.acme]);

    const made = await add(ev({ body: { orgId: ORG, name: "Splash Pools", default_category: "amenities" } }));
    expect(made).toMatchObject({ created: true, vendor: { label: "Splash Pools", default_category: "amenities" } });
    expect(rows("hoa_vendors").find((v) => v.id === made.vendor.id)).toMatchObject({ organization: ORG, company: "Splash Pools", status: "active", show_to_members: false });
    const again = await add(ev({ body: { orgId: ORG, name: "splash pools" } }));
    expect(again).toMatchObject({ created: false, vendor: { id: made.vendor.id } });
    expect(rows("hoa_vendors").filter((v) => v.company === "Splash Pools")).toHaveLength(1);
  });

  it("is for those who may enter money", async () => {
    as(PERSONAS.owner);
    await expect(search(ev({ query: { orgId: ORG, q: "x" } }))).rejects.toMatchObject({ statusCode: 403 });
    await expect(add(ev({ body: { orgId: ORG, name: "X" } }))).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("Merge Vendors", () => {
  it("moves the expenses, bank rows, names and every other relation; archives the other; one Ledger line", async () => {
    const res = await merge(ev({ body: MERGE }));
    expect(res).toMatchObject({ merged: true, moved: { expenses: 1, bank_rows: 2, names: 2, other: 3 } });
    expect(rows("payment_expenses").find((e) => e.id === E.b)).toMatchObject({ vendor_ref: V.fpl, vendor: "Florida Power & Light" });
    expect(rows("bank_transactions").find((r) => r.vendor === V.fplShort)).toBeUndefined();
    expect(rows("bank_row_lines")[0]!.vendor).toBe(V.fpl);
    expect(rows("hoa_channels")[0]!.vendor).toBe(V.fpl);
    // A project lists a vendor once: the one already on it keeps its line.
    expect(rows("hoa_projects_vendors").map((l) => [l.hoa_projects_id, l.hoa_vendors_id])).toEqual(expect.arrayContaining([[ID.project, V.fpl], [uuid(72), V.fpl]]));
    expect(rows("hoa_projects_vendors").filter((l) => l.hoa_projects_id === ID.project)).toHaveLength(1);
    expect(rows("hoa_projects_vendors").some((l) => l.hoa_vendors_id === V.fplShort)).toBe(false);

    // Its name becomes an other name; the name both had is not doubled.
    const mine = rows("payment_names").filter((n) => n.vendor === V.fpl && !n.end_date).map((n) => n.name).sort();
    expect(mine.filter((n) => n === "FPL")).toHaveLength(1);
    expect(mine).toContain("FPL ENERGY");
    expect(rows("payment_names").find((n) => n.id === uuid(723))!.end_date).toBeTruthy();

    expect(vendor(V.fplShort)).toMatchObject({ status: "archived" });
    expect(rows("hoa_vendors").some((v) => v.id === V.fplShort)).toBe(true);
    expect(cap.ledger.map((e) => e.event_type)).toEqual(["vendors_merged"]);
    expect(cap.ledger[0].summary).toMatch(/merged FPL Energy into Florida Power & Light: 1 expense, 2 bank rows, 2 names, 3 other records moved\. FPL Energy is now archived\./);
  });

  it("shows as one bar with the summed total in buildFinances", async () => {
    const asRows = () => rows("payment_expenses").map((e) => ({ ...e, vendor_ref: rows("hoa_vendors").find((v) => v.id === e.vendor_ref) ? { id: e.vendor_ref, name: rows("hoa_vendors").find((v) => v.id === e.vendor_ref)!.company, hoa_member: null } : null }));
    const input = (expenses: any[]) => ({
      viewer: "board" as const, allocations: [], requestTypes: new Map<string, string>(), expenses,
      funds: [{ id: "f-op", name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: "2027-01-01" }],
      startMonth: 1, today: "2027-06-15", year: 2027,
    });
    const before = buildFinances(input(asRows()) as any);
    expect(before.byVendor!.filter((b) => b.kind === "vendor").map((b) => b.name).sort()).toEqual(["Acme Roofing LLC", "FPL Energy", "Florida Power & Light"]);
    await merge(ev({ body: MERGE }));
    const after = buildFinances(input(asRows()) as any);
    const bars = after.byVendor!.filter((b) => b.kind === "vendor");
    expect(bars.map((b) => [b.name, b.total])).toEqual([["Florida Power & Light", 425.5], ["Acme Roofing LLC", 40]]);
  });

  it("finishes after a partial failure and never doubles: the Ledger line failed, the vendor stayed open", async () => {
    vi.stubGlobal("writeAuditEntry", async () => {
      throw new Error("ledger down");
    });
    await expect(merge(ev({ body: MERGE }))).rejects.toMatchObject({ statusCode: 500 });
    expect(vendor(V.fplShort).status).toBe("active");
    expect(rows("payment_expenses").find((e) => e.id === E.b)!.vendor_ref).toBe(V.fpl);
    const namesAfterFirst = rows("payment_names").length;

    vi.stubGlobal("writeAuditEntry", async (entry: any) => {
      cap.ledger.push(entry);
      return "ok";
    });
    // Something still pointing at the other vendor when the retry runs.
    rows("bank_transactions").push({ id: uuid(733), organization: ORG, vendor: V.fplShort, amount: "-9.00" });
    const res = await merge(ev({ body: MERGE }));
    expect(res.merged).toBe(true);
    expect(res.moved).toMatchObject({ expenses: 0, bank_rows: 1, names: 0 });
    expect(rows("payment_names")).toHaveLength(namesAfterFirst);
    expect(vendor(V.fplShort).status).toBe("archived");
    expect(cap.ledger.map((e) => e.event_type)).toEqual(["vendors_merged"]);

    // A third time has nothing to do and writes nothing.
    const done = await merge(ev({ body: MERGE }));
    expect(done).toMatchObject({ merged: false });
    expect(cap.ledger).toHaveLength(1);
  });

  it("is the admin's, and both vendors must be this community's", async () => {
    as(PERSONAS.board);
    await expect(merge(ev({ body: MERGE }))).rejects.toMatchObject({ statusCode: 403 });
    as(PERSONAS.admin);
    await expect(merge(ev({ body: { ...MERGE, drop: V.theirs } }))).rejects.toMatchObject({ statusCode: 400, data: { reason: "missing" } });
    await expect(merge(ev({ body: { ...MERGE, drop: V.fpl } }))).rejects.toMatchObject({ statusCode: 400, data: { reason: "same" } });
    expect(rows("payment_expenses").find((e) => e.id === E.b)!.vendor_ref).toBe(V.fplShort);
    expect(cap.ledger).toHaveLength(0);
  });
});

describe("Vendors to tidy", () => {
  it("lists each distinct typed name with its count and total, and assigns a vendor to all of it, keeping the typed text", async () => {
    as(PERSONAS.board);
    const r = await tidy(ev({ query: { orgId: ORG } }));
    expect(r.groups).toEqual([{ name: "Splash Pools", key: "splash pools", count: 2, total: 100 }]);

    const made = await tidyAssign(ev({ body: { orgId: ORG, name: "Splash Pools", add: true, default_category: "amenities" } }));
    expect(made).toMatchObject({ assigned: 3, vendor: { label: "Splash Pools" }, recorded: true });
    // One board-only line for all three, as any re-tag.
    expect(cap.ledger).toHaveLength(1);
    expect(cap.ledger[0]).toMatchObject({ event_type: "expense_retagged", visibility: "board" });
    for (const id of [E.typed1, E.typed2, E.draft]) expect(rows("payment_expenses").find((e) => e.id === id)).toMatchObject({ vendor_ref: made.vendor.id });
    expect(rows("payment_expenses").find((e) => e.id === E.typed2)!.vendor).toBe("splash pools");
    expect((await tidy(ev({ query: { orgId: ORG } }))).groups).toEqual([]);
  });

  it("assigns to an existing vendor of this community only", async () => {
    await expect(tidyAssign(ev({ body: { orgId: ORG, name: "Splash Pools", vendor: V.theirs } }))).rejects.toMatchObject({ statusCode: 400 });
    const ok = await tidyAssign(ev({ body: { orgId: ORG, name: "Splash Pools", vendor: V.acme } }));
    expect(ok.assigned).toBe(3);
  });

  it("is for the board, not owners", async () => {
    as(PERSONAS.owner);
    await expect(tidy(ev({ query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
  });
});
