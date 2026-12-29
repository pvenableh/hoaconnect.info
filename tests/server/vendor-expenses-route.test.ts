/**
 * GET /api/org/vendors/[id]/expenses and GET /api/org/vendors/with-expenses
 * (docs/plan-finance-dashboard.md §4b): the board reads every expense recorded
 * to a vendor; an owner reads what Finances counts for owners, only while both
 * switches are on, and never learns that an owner was the one paid.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "org-lenox";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const V = { acme: id(1), jane: id(2), linked: id(3), legal: id(4), unpaid: id(5), theirs: id(6), old: id(7) };

let session: { user: { id: string } } | null;
let me: Record<string, unknown>;
let org: Record<string, unknown>;
let modules: Record<string, boolean>;
let booksStart: string | null;
let typedMonths: string[];
let batches: any[];
let calls: string[];

const vendors: any[] = [
  { id: V.acme, organization: ORG, company: "Acme Roofing", name: "Sam Contact", email: "sam@acme.test", phone: "555-0100", show_to_members: false },
  // An owner, by name only and by the member link.
  { id: V.jane, organization: ORG, company: null, name: "Jane Doe" },
  { id: V.linked, organization: ORG, company: "Harbor Consulting", hoa_member: "m-2" },
  { id: V.legal, organization: ORG, company: "Legal Eagles" },
  { id: V.unpaid, organization: ORG, company: "Not Paid Yet Co" },
  { id: V.theirs, organization: "org-other", company: "Their Vendor" },
  { id: V.old, organization: ORG, company: "Before Books Inc" },
];
const e = (n: string, vendor: string, over: Record<string, unknown> = {}) => ({
  id: n, organization: ORG, status: "paid", title: `Job ${n}`, amount: "100.00", category: "maintenance", fund: null,
  paid_date: "2027-03-01", expense_date: "2027-02-20", vendor: null, vendor_ref: vendor, date_created: "2027-02-20T10:00:00Z",
  notes: "SECRET NOTE", receipt: "SECRET-RECEIPT", paid_reference: "Bank: ZELLE TO SAM", void_reason: null, ...over,
});
const expenses: any[] = [
  e("e-new", V.acme, { paid_date: "2027-05-02", amount: "250.50", title: "Roof patch" }),
  e("e-last", V.acme, { paid_date: "2026-12-30", amount: "80.00", title: "Gutters" }),
  // Before Operating opened: inside its opening balance.
  e("e-opening", V.acme, { paid_date: "2025-06-01", amount: "999.00", title: "Pre-opening job" }),
  // A fund owners do not see.
  e("e-hidden", V.acme, { fund: "f-res", amount: "5000.00", title: "Reserve roof" }),
  e("e-draft", V.acme, { status: "draft", paid_date: null, title: "Draft job" }),
  e("e-sub", V.acme, { status: "submitted", paid_date: null, title: "Submitted job" }),
  e("e-void", V.acme, { status: "void", title: "Voided job", void_reason: "SECRET REASON" }),
  // Names an owner in its title: Finances counts it under "Refunds to owners".
  e("e-refund", V.acme, { title: "Reimburse Jane Doe for shingles" }),
  e("e-jane", V.jane, { title: "Overpayment" }),
  e("e-linked", V.linked),
  e("e-legal", V.legal, { fund: "f-res" }),
  e("e-unpaid", V.unpaid, { status: "approved", paid_date: null }),
  e("e-old", V.old, { paid_date: "2026-04-01" }),
];

beforeEach(async () => {
  session = { user: { id: "u-1" } };
  me = { member_type: "owner", units: [] };
  org = { id: ORG, fiscal_year_start_month: 1, owners_see_finances: true, owners_see_vendors: true };
  modules = { expenses: true, bank_feed: true };
  booksStart = null;
  typedMonths = [];
  batches = [];
  calls = [];
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getQuery", (ev: any) => ev?.__query ?? {});
  vi.stubGlobal("getRouterParam", (ev: any, k: string) => ev?.__params?.[k]);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireUserSession", async () => {
    if (!session) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return session;
  });
  vi.stubGlobal("requireModule", async (_e: any, _o: string, key: string) => {
    calls.push(`module:${key}`);
    if (!modules[key]) throw Object.assign(new Error("module_off"), { statusCode: 404 });
  });
  vi.stubGlobal("orgGateOf", async () => ({ modules }));
  vi.stubGlobal("moduleOn", (m: Record<string, boolean>, k: string) => m?.[k] !== false);
  vi.stubGlobal("gateOn", (o: { modules?: Record<string, boolean> } | null, k: string) => !!o && o.modules?.[k] !== false);
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  const access = await import("#core/server/utils/money-access");
  for (const k of ["orgHatsFrom", "moneyAccessFrom"]) vi.stubGlobal(k, (access as any)[k]);
  const approvals = await import("#core/server/utils/money-approvals");
  for (const k of ["orgMembersSpec", "seatsOfMembers"]) vi.stubGlobal(k, (approvals as any)[k]);
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches.push(specs);
    // As Directus answers: only this filter's rows, and only the fields asked for.
    const want = specs.expenses.filter.vendor_ref._eq;
    const asked = new Set(specs.expenses.fields.map((f: string) => f.split(".")[0]));
    const vendor = vendors.find((v) => v.id === specs.vendor?.filter.id._eq && v.organization === specs.vendor.filter.organization._eq);
    return {
      members: [
        { id: "m-1", user: "u-1", first_name: "Pat", last_name: "Owner", status: "active", role: null, manager_permissions: null, board_member_terms: [], ...me },
        { id: "m-2", user: "u-2", first_name: "Jane", last_name: "Doe", status: "active", role: null, member_type: "owner", board_member_terms: [] },
      ],
      org: [org],
      funds: [
        { id: "f-op", name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: "2026-01-01" },
        { id: "f-res", name: "Reserve", kind: "reserve", status: "active", owner_visible: false, opening_balance_date: null },
      ],
      expenses: expenses
        .filter((x) => x.organization === specs.expenses.filter.organization._eq && (!want || x.vendor_ref === want))
        .map((x) => Object.fromEntries(Object.entries({ ...x, vendor_ref: vendors.find((v) => v.id === x.vendor_ref) }).filter(([k]) => asked.has(k)))),
      vendor: vendor ? [Object.fromEntries(specs.vendor.fields.map((f: string) => [f, vendor[f]]))] : [],
      bank: [{ expense: "e-new" }],
      startOrg: [{ id: ORG, books_start_date: booksStart }],
      startOpening: [],
      typedMonths: typedMonths.map((month) => ({ month })),
    };
  });
});

const one = async (vendor: string) =>
  ((await import("#core/server/api/org/vendors/[id]/expenses.get")).default as any)({ __query: { orgId: ORG }, __params: { id: vendor } });
const list = async () => ((await import("#core/server/api/org/vendors/with-expenses.get")).default as any)({ __query: { orgId: ORG } });
const titles = (r: any) => r.years.flatMap((y: any) => y.lines.map((l: any) => l.title));

describe("one vendor, as the board", () => {
  it.each([
    ["an admin", { role: "role-admin" }],
    ["a board seat", { member_type: null, board_member_terms: [{ title: "treasurer", status: "published", term_start: null, term_end: null }] }],
  ])("%s reads every expense with its status, whatever the switches say", async (_n, hat) => {
    me = hat;
    org.owners_see_finances = false;
    org.owners_see_vendors = false;
    const r = await one(V.acme);
    expect(r).toMatchObject({ viewer: "board", name: "Acme Roofing" });
    expect(r.years.map((y: any) => [y.year, y.paid])).toEqual([[2027, 5350.5], [2026, 80], [2025, 999]]);
    expect(titles(r)).toHaveLength(8);
    expect(r.beforeOpening).toBe(999);
    expect(r.years[0].lines[0]).toEqual({ date: "2027-05-02", title: "Roof patch", category: "Repairs and maintenance", amount: 250.5, expenseId: "e-new", status: "paid", atBank: true });
    expect(r.years[0].lines.filter((l: any) => l.atBank)).toHaveLength(1);
    expect(batches).toHaveLength(1);
  });

  it("opens an owner who was paid and a vendor with nothing, but not another community's", async () => {
    me = { role: "role-admin" };
    expect((await one(V.jane)).name).toBe("Jane Doe");
    await expect(one(V.theirs)).rejects.toMatchObject({ statusCode: 404 });
    await expect(one("not-an-id")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("says nothing of the bank while the bank feed is off", async () => {
    me = { role: "role-admin" };
    modules.bank_feed = false;
    expect((await one(V.acme)).years[0].lines[0].atBank).toBe(false);
  });
});

describe("one vendor, as an owner", () => {
  it("reads what Finances counts: paid, in a visible fund, after its opening, naming no owner", async () => {
    const r = await one(V.acme);
    expect(r).toEqual({
      viewer: "owner",
      name: "Acme Roofing",
      years: [
        { year: 2027, label: "2027", paid: 250.5, lines: [{ date: "2027-05-02", title: "Roof patch", category: "Repairs and maintenance", amount: 250.5 }] },
        { year: 2026, label: "2026", paid: 80, lines: [{ date: "2026-12-30", title: "Gutters", category: "Repairs and maintenance", amount: 80 }] },
      ],
    });
    const json = JSON.stringify(r);
    for (const leak of ["SECRET", "ZELLE", "Sam Contact", "acme.test", "555-0100", "e-new", "status", "atBank", "Jane", V.acme]) expect(json).not.toContain(leak);
  });

  it("403 with either switch off, before anything is said about the vendor", async () => {
    org.owners_see_vendors = false;
    await expect(one(V.acme)).rejects.toMatchObject({ statusCode: 403 });
    await expect(one(V.theirs)).rejects.toMatchObject({ statusCode: 403 });
    // Unset is off.
    org.owners_see_vendors = null;
    await expect(one(V.acme)).rejects.toMatchObject({ statusCode: 403 });
    org.owners_see_vendors = true;
    org.owners_see_finances = false;
    await expect(one(V.acme)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("404, one and the same, for an owner who was paid, a hidden fund's vendor, an unpaid one, another community's and none", async () => {
    const said = new Set<string>();
    for (const v of [V.jane, V.linked, V.legal, V.unpaid, V.theirs, id(99)]) {
      const err = await one(v).then(() => null, (x: any) => x);
      expect(err, v).toMatchObject({ statusCode: 404 });
      said.add(err.message);
    }
    expect(said.size).toBe(1);
  });

  it("leaves out a year that ended before the books start, as Finances does", async () => {
    expect((await one(V.old)).years).toHaveLength(1);
    booksStart = "2027-01-01";
    await expect(one(V.old)).rejects.toMatchObject({ statusCode: 404 });
    expect((await one(V.acme)).years.map((y: any) => y.year)).toEqual([2027]);
  });
});

describe("who else", () => {
  it("401 without a session, 400 without a community", async () => {
    session = null;
    await expect(one(V.acme)).rejects.toMatchObject({ statusCode: 401 });
    await expect(list()).rejects.toMatchObject({ statusCode: 401 });
    session = { user: { id: "u-1" } };
    await expect(((await import("#core/server/api/org/vendors/with-expenses.get")).default as any)({ __query: {} })).rejects.toMatchObject({ statusCode: 400 });
  });

  it.each([
    ["a tenant", { member_type: "tenant", units: [] }],
    ["a manager", { member_type: null, role: "role-pm", manager_permissions: { projects: true } }],
    ["the bookkeeper grant, which does not include expenses", { member_type: null, role: "role-pm", manager_permissions: { bookkeeper: true } }],
    ["someone with no membership here", { user: "u-9" }],
  ])("403 for %s, the role before the module", async (_n, hat) => {
    me = hat;
    modules.expenses = false;
    await expect(one(V.acme)).rejects.toMatchObject({ statusCode: 403 });
    await expect(list()).rejects.toMatchObject({ statusCode: 403 });
    expect(calls).toEqual([]);
  });

  it("404 when the Expenses module is off", async () => {
    modules.expenses = false;
    await expect(one(V.acme)).rejects.toMatchObject({ statusCode: 404 });
    await expect(list()).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("the vendors that have a page", () => {
  it("an owner gets exactly the ones that open, and none with vendors off", async () => {
    const { vendorIds } = await list();
    expect([...vendorIds].sort()).toEqual([V.acme, V.old].sort());
    for (const v of vendorIds) await expect(one(v)).resolves.toBeTruthy();
    org.owners_see_vendors = false;
    expect(await list()).toEqual({ vendorIds: [] });
  });

  it("the board gets every vendor with an expense", async () => {
    me = { role: "role-admin" };
    expect((await list()).vendorIds.sort()).toEqual([V.acme, V.jane, V.linked, V.legal, V.unpaid, V.old].sort());
  });
});

describe("a month the board typed (docs/spec-finance-year-parts.md §5.3)", () => {
  it("leaves only that month's expenses out for an owner, and names it for the board", async () => {
    const before = titles(await one(V.acme));
    typedMonths = ["2027-05", "2027-01"];
    expect(titles(await one(V.acme))).toEqual(before.filter((t: string) => t !== "Roof patch"));
    me = { role: "role-admin" };
    const r = await one(V.acme);
    expect(titles(r)).toContain("Roof patch");
    expect(r.typedMonths).toEqual(["2027-05"]);
  });
});
