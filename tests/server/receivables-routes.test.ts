/**
 * The receivables reads (docs/spec-receivables.md §3, §4, build step 8): open,
 * payments, aging and statement. Who sees what (§3 read rows), the module
 * gate, owner-own statements, and that each route asks Directus once.
 * Against a small in-memory community; the memberships are read as the routes
 * read them, so the gates are the real ones. The new transaction fields and
 * `payment_deposits` are mocked here (the instance does not have them yet).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RELATIONS, readSpec, ev } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());
const statementPayLink = vi.fn(async () => ({ url: "https://app.test/pay/tok", shortUrl: "https://app.test/p/K7M2-QX9R-4T", code: "K7M2-QX9R-4T", expiresAt: "2027-02-10T00:00:00.000Z" }));
vi.mock("#core/server/utils/statement-pay-link", () => ({ statementPayLink: (...a: unknown[]) => statementPayLink(...(a as [])) }));

const ORG = "org-1";
const OTHER = "org-2";
const OP = "f-op", RES = "f-res";
const ROLE_ADMIN = "role-admin";
const ROLE_PM = "role-pm";

Object.assign(RELATIONS, {
  hoa_members: { user: "directus_users" },
  payment_requests: { member: "hoa_members", unit: "hoa_units", fund: "finance_funds" },
  payment_allocations: { member: "hoa_members", payment_request: "payment_requests", transaction: "payment_transactions", fund: "finance_funds" },
  payment_transactions: { member: "hoa_members", deposit: "payment_deposits", recorded_by: "directus_users" },
  hoa_member_units: { unit_id: "hoa_units", member_id: "hoa_members" },
});

const WHO = {
  admin: { userId: "uA", role: ROLE_ADMIN },
  board: { userId: "uB", term: true },
  billing: { userId: "uM", role: ROLE_PM, grants: { billing: true } },
  plain: { userId: "uN", role: ROLE_PM, grants: { projects: true } },
  owner: { userId: "uO" },
  owner2: { userId: "uP" },
  pending: { userId: "uQ", status: "pending" },
  outsider: { userId: "uX", none: true },
} as Record<string, any>;

const state: any = { who: "admin", db: {}, requests: [], headers: {}, specs: [] };

function seed() {
  const members = Object.entries(WHO)
    .filter(([, w]) => !w.none)
    .map(([k, w]) => ({
      id: `m-${k}`, user: w.userId, organization: ORG, status: w.status ?? "active", role: w.role ?? null, first_name: k, last_name: "Person",
      email: null, manager_permissions: w.grants ?? null,
      board_member_terms: w.term ? [{ title: "director", status: "published", term_start: null, term_end: null }] : [],
    }));
  const charge = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, title: `Charge ${id}`, request_type: "monthly_dues", fund: null, unit: "u-12", amount: "100.00", amount_paid: "0.00",
    amount_remaining: "100.00", due_date: "2026-10-01", date_created: "2026-09-01T00:00:00.000Z", status: "active", ...extra,
  });
  const alloc = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, fund: OP, member: "m-owner", payment_request: null, ...extra });
  return {
    directus_users: Object.values(WHO).map((w) => ({ id: w.userId, first_name: null, last_name: null })),
    hoa_members: members,
    hoa_organizations: [
      { id: ORG, modules: { finance_level: "collect" }, active_addons: null, is_demo: false, allocation_order: null },
      { id: OTHER, modules: {} },
    ],
    hoa_units: [{ id: "u-12", organization: ORG, unit_number: "12" }, { id: "u-14", organization: ORG, unit_number: "14" }, { id: "u-x", organization: OTHER, unit_number: "1" }],
    hoa_member_units: [
      { id: "mu1", member_id: "m-owner", unit_id: "u-12" },
      { id: "mu2", member_id: "m-owner2", unit_id: "u-12" },
      { id: "mu3", member_id: "m-board", unit_id: "u-14" },
    ],
    finance_funds: [
      { id: OP, organization: ORG, name: "Operating", kind: "operating", status: "active", sort: 0, date_created: "2026-01-01T00:00:00.000Z" },
      { id: RES, organization: ORG, name: "Reserve", kind: "reserve", status: "active", sort: 1, date_created: "2026-01-01T00:00:00.000Z" },
    ],
    payment_requests: [
      charge("c1", { member: "m-owner" }),
      charge("c2", { member: "m-owner", fund: RES, status: "partially_paid", amount: "200.00", amount_paid: "50.00", amount_remaining: "150.00", due_date: "2026-11-20" }),
      charge("c3", { member: "m-owner2", status: "overdue", amount: "80.00", amount_remaining: "80.00", due_date: "2026-09-01" }),
      charge("c4", { member: "m-board", unit: "u-14", amount: "60.00", amount_remaining: "60.00", due_date: "2026-12-20" }),
      charge("c5", { member: "m-owner", status: "paid", amount: "30.00", amount_paid: "30.00", amount_remaining: "0.00", due_date: "2026-10-02" }),
      charge("c6", { member: "m-owner", status: "canceled" }),
      { ...charge("c-x", { member: "m-x" }), organization: OTHER },
    ],
    payment_deposits: [{ id: "d1", organization: ORG, status: "open", reference: "slip 1", deposit_date: null, bank_total: null }],
    payment_transactions: [
      { id: "t1", organization: ORG, member: "m-owner", status: "succeeded", amount: "50.00", date_created: "2026-11-25T10:00:00.000Z", stripe_payment_intent_id: "offline_0b8f6f6a-0000-4000-8000-000000000001", method: "check", reference: "1042", received_on: "2026-11-25", deposit: "d1", recorded_by: "uA", notes: null },
      { id: "t2", organization: ORG, member: "m-owner", status: "succeeded", amount: "20.00", date_created: "2026-11-26T10:00:00.000Z", stripe_payment_intent_id: "offline_0b8f6f6a-0000-4000-8000-000000000002", method: "cash", reference: null, received_on: "2026-11-26", deposit: null, recorded_by: "uA", notes: null },
      { id: "t3", organization: ORG, member: "m-owner", status: "succeeded", amount: "30.00", date_created: "2026-10-02T10:00:00.000Z", stripe_payment_intent_id: "pi_abc", method: null, reference: null, received_on: null, deposit: null, recorded_by: null, notes: null },
      { id: "t4", organization: ORG, member: "m-owner", status: "failed", amount: "99.00", date_created: "2026-11-27T10:00:00.000Z", stripe_payment_intent_id: "pi_bad", method: null },
      { id: "t-x", organization: OTHER, member: "m-x", status: "succeeded", amount: "5.00", date_created: "2026-11-28T10:00:00.000Z", stripe_payment_intent_id: "pi_x", method: null },
    ],
    payment_allocations: [
      alloc("a1", { kind: "payment", fund: RES, payment_request: "c2", amount: "50.00", date: "2026-11-25", transaction: "t1" }),
      alloc("a2", { kind: "credit", amount: "20.00", date: "2026-11-26", transaction: "t2" }),
      alloc("a3", { kind: "payment", payment_request: "c5", amount: "30.00", date: "2026-10-02", transaction: "t3" }),
      { ...alloc("a-x", { kind: "payment", amount: "5.00", date: "2026-11-28", transaction: "t-x" }), organization: OTHER, member: "m-x" },
    ],
  } as Record<string, any[]>;
}

/** The fixture has no o2m: a `member.units.unit_id` filter becomes the member ids on that unit. */
function unfoldUnits(db: any, filter: any): any {
  if (Array.isArray(filter)) return filter.map((f) => unfoldUnits(db, f));
  if (!filter || typeof filter !== "object") return filter;
  const out: any = {};
  for (const [k, v] of Object.entries<any>(filter)) {
    if (k === "member" && v?.units?.unit_id) {
      const ids = db.hoa_member_units.filter((r: any) => r.unit_id === v.units.unit_id._eq).map((r: any) => r.member_id);
      out[k] = { id: { _in: ids } };
    } else out[k] = unfoldUnits(db, v);
  }
  return out;
}

/** The fixture ignores `offset`: take it here. */
const paged = (rows: any[], s: any) => (s.offset ? rows.slice(s.offset, s.offset + (s.limit ?? rows.length)) : rows);

let routes: Record<string, (e: any) => Promise<any>>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("setHeader", (_e: any, k: string, v: string) => (state.headers[k] = v));
  vi.stubGlobal("requireUserSession", async () => {
    if (state.who === "nobody") throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: WHO[state.who].userId } };
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async () => {
      state.requests.push("direct");
      return [];
    },
  }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    state.requests.push("batch");
    state.specs.push(specs);
    return Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, paged(readSpec(state.db, { ...s, filter: unfoldUnits(state.db, s.filter), limit: s.offset ? -1 : s.limit }), s)]));
  });
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === ROLE_ADMIN);
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === ROLE_PM);
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("orgHatsFrom", access.orgHatsFrom);
  const approvals = await import("#core/server/utils/money-approvals");
  vi.stubGlobal("orgMembersSpec", approvals.orgMembersSpec);
  vi.stubGlobal("seatsOfMembers", approvals.seatsOfMembers);
  const billing = await import("#core/server/utils/billing-access");
  // `state.readOnly`: the caller reads receivables but may not record payments.
  vi.stubGlobal("receivablesAccessFrom", async (...a: any[]) => {
    const access = await (billing.receivablesAccessFrom as any)(...a);
    return state.readOnly ? { ...access, canRecord: false } : access;
  });
  vi.stubGlobal("requireReceivablesReadFrom", billing.requireReceivablesReadFrom);
  const addons = await import("#core/server/utils/addons");
  for (const k of ["requireModule", "rememberOrgGate"] as const) vi.stubGlobal(k, addons[k]);
  const util = await import("#core/server/utils/receivables");
  for (const [k, v] of Object.entries(util)) vi.stubGlobal(k, v);
  const load = async (p: string) => (await import(/* @vite-ignore */ p)).default;
  routes = {
    open: await load("#core/server/api/org/receivables/open.get"),
    payments: await load("#core/server/api/org/receivables/payments.get"),
    aging: await load("#core/server/api/org/receivables/aging.get"),
    statement: await load("#core/server/api/org/receivables/statement.get"),
    people: await load("#core/server/api/org/receivables/people.get"),
  };
});

beforeEach(() => {
  state.who = "admin";
  state.db = seed();
  state.requests = [];
  state.headers = {};
  state.specs = [];
  state.readOnly = false;
  statementPayLink.mockClear();
  vi.stubEnv("RECEIVABLES_FIELDS", "1");
});

const as = (w: string) => (state.who = w);
const call = (name: string, query: any = {}) => routes[name]!(ev({ query: { orgId: ORG, ...query } }));
const status = async (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const oneBatch = () => expect(state.requests).toEqual(["batch"]);

const ROUTES: Array<[string, any]> = [
  ["open", { memberId: "m-owner" }],
  ["people", {}],
  ["payments", {}],
  ["aging", {}],
];

describe("who reads receivables (§3)", () => {
  it("an admin, a board seat and a manager with billing read every route", async () => {
    for (const w of ["admin", "board", "billing"]) {
      as(w);
      for (const [name, q] of ROUTES) expect(await status(call(name, q)), `${w} ${name}`).toBe(200);
      expect(await status(call("statement", { memberId: "m-owner" })), `${w} statement`).toBe(200);
    }
  });

  it("an owner, a manager without billing, a pending member and a stranger read nothing but their own statement", async () => {
    for (const w of ["owner", "plain", "pending", "outsider"]) {
      as(w);
      for (const [name, q] of ROUTES) expect(await status(call(name, q)), `${w} ${name}`).toBe(403);
    }
    as("pending");
    expect(await status(call("statement", { memberId: "m-pending" }))).toBe(403);
    as("outsider");
    expect(await status(call("statement", { memberId: "m-owner" }))).toBe(403);
  });

  it("401 signed out, 400 without an org", async () => {
    as("nobody");
    expect(await status(call("aging"))).toBe(401);
    as("admin");
    expect(await status(routes.aging!(ev({ query: {} })))).toBe(400);
  });

  it("the role is decided before the module: a member below Collect gets 403, an admin 404 module_off", async () => {
    state.db.hoa_organizations[0].modules = { finance_level: "records" };
    for (const [name, q] of ROUTES) {
      as("owner");
      expect(await status(call(name, q))).toBe(403);
      as("admin");
      expect(await status(call(name, q))).toBe(404);
    }
    expect(await status(call("statement", { memberId: "m-owner" }))).toBe(404);
  });
});

describe("GET receivables/open", () => {
  it("one household: open charges with fund, unit and remaining, held credit, the apply order; one batch", async () => {
    const r = await call("open", { memberId: "m-owner" });
    oneBatch();
    expect(r.charges.map((c: any) => [c.id, c.remainingCents, c.fundName, c.unitNumber])).toEqual([
      ["c1", 10000, "Operating", "12"],
      ["c2", 15000, "Reserve", "12"],
    ]);
    expect(r.credit).toEqual([{ memberId: "m-owner", memberName: "owner Person", cents: 2000 }]);
    expect(r.creditCents).toBe(2000);
    expect(r.applyOrder).toBe("due_date_then_type");
  });

  it("one unit: every member's charges and the members on it, nobody from another unit", async () => {
    const r = await call("open", { unitId: "u-12" });
    oneBatch();
    expect(r.charges.map((c: any) => c.id)).toEqual(["c3", "c1", "c2"]);
    expect(r.unit).toEqual({ id: "u-12", unitNumber: "12" });
    expect(r.members.map((m: any) => m.id).sort()).toEqual(["m-owner", "m-owner2"]);
  });

  it("another community's household or unit is a 404; no subject, or both, is a 400", async () => {
    expect(await status(call("open", { memberId: "m-x" }))).toBe(404);
    expect(await status(call("open", { unitId: "u-x" }))).toBe(404);
    expect(await status(call("open", {}))).toBe(400);
    expect(await status(call("open", { memberId: "m-owner", unitId: "u-12" }))).toBe(400);
  });
});

describe("GET receivables/payments", () => {
  it("online and offline payments, newest first, with their allocation lines; the failed and foreign ones left out", async () => {
    const r = await call("payments");
    oneBatch();
    expect(r.payments.map((p: any) => p.id)).toEqual(["t2", "t1", "t3"]);
    const t1 = r.payments.find((p: any) => p.id === "t1");
    expect(t1).toMatchObject({ method: "check", offline: true, reference: "1042", receivedOn: "2026-11-25", amount: 50, memberName: "owner Person" });
    expect(t1.deposit).toEqual({ id: "d1", status: "open", reference: "slip 1", depositDate: null });
    expect(t1.allocations).toEqual([{ id: "a1", kind: "payment", chargeId: "c2", fundId: RES, fundName: "Reserve", amount: 50, date: "2026-11-25" }]);
    expect(r.payments.find((p: any) => p.id === "t3")).toMatchObject({ method: "online", offline: false, receivedOn: "2026-10-02", deposit: null });
  });

  it("filters by method, deposit and date, and pages", async () => {
    const ids = async (q: any) => (await call("payments", q)).payments.map((p: any) => p.id);
    expect(await ids({ method: "check" })).toEqual(["t1"]);
    expect(await ids({ method: "online" })).toEqual(["t3"]);
    expect(await ids({ depositId: "d1" })).toEqual(["t1"]);
    expect(await ids({ from: "2026-11-01", to: "2026-11-25" })).toEqual(["t1"]);
    expect(await ids({ from: "2026-10-01", to: "2026-10-31" })).toEqual(["t3"]);
    const page = await call("payments", { limit: 2 });
    expect(page.payments).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    expect((await call("payments", { limit: 2, offset: 2 })).payments.map((p: any) => p.id)).toEqual(["t3"]);
    expect(await status(call("payments", { method: "barter" }))).toBe(400);
    expect(await status(call("payments", { from: "yesterday" }))).toBe(400);
  });

  it("reads before the schema exists: rows without the new fields come back as online or old manual payments", async () => {
    vi.stubEnv("RECEIVABLES_FIELDS", "0");
    for (const t of state.db.payment_transactions) for (const f of ["method", "reference", "received_on", "deposit", "recorded_by"]) delete t[f];
    state.db.payment_transactions[0].stripe_payment_intent_id = "manual_c2";
    const r = await call("payments");
    expect(r.payments.find((p: any) => p.id === "t1")).toMatchObject({ method: "other", offline: true, deposit: null, receivedOn: "2026-11-25" });
    expect(r.payments.find((p: any) => p.id === "t3")).toMatchObject({ method: "online" });
    const ids = async (q: any) => (await call("payments", q)).payments.map((p: any) => p.id);
    expect(await ids({ method: "online" })).toEqual(["t3"]);
    expect(await ids({ method: "other" })).toEqual(["t2", "t1"]);
    expect(await ids({ method: "check" })).toEqual([]);
    expect(await ids({ depositId: "d1" })).toEqual([]);
    expect(await ids({ from: "2026-11-01", to: "2026-11-25" })).toEqual(["t1"]);
  });

  it("before the schema, no route names a field Directus does not have yet (it would refuse the read)", async () => {
    vi.stubEnv("RECEIVABLES_FIELDS", "0");
    const LATER = /(^|\.)(method|reference|received_on|recorded_by|deposit)(\.|$)/;
    await call("payments", { method: "check", depositId: "d1", from: "2026-11-01" });
    await call("statement", { memberId: "m-owner", from: "2026-01-01", to: "2026-12-04" });
    await call("open", { memberId: "m-owner" });
    await call("aging");
    await call("people");
    const named = (f: any): string[] => (f && typeof f === "object" ? Object.entries(f).flatMap(([k, v]) => [k, ...named(v)]) : []);
    for (const specs of state.specs) {
      for (const [key, spec] of Object.entries<any>(specs)) {
        if (!["payment_transactions", "payment_allocations"].includes(spec.collection)) continue;
        const txFields = spec.collection === "payment_transactions" ? spec.fields : spec.fields.filter((f: string) => f.startsWith("transaction."));
        expect(txFields.filter((f: string) => LATER.test(f.replace(/^transaction\./, ""))), key).toEqual([]);
        expect(named(spec.filter).filter((k) => ["method", "reference", "received_on", "deposit"].includes(k)), key).toEqual([]);
      }
    }
  });
});

describe("GET receivables/aging", () => {
  it("per fund, Operating first, by household, as of a day", async () => {
    const r = await call("aging", { asOf: "2026-12-04" });
    oneBatch();
    expect(r.funds.map((f: any) => f.fundName)).toEqual(["Operating", "Reserve"]);
    const op = r.funds[0].report;
    expect(op.totals).toMatchObject({ outstanding: 240, current: 60, d61_90: 100, d90_plus: 80 });
    expect(op.rows.map((x: any) => x.memberName).sort()).toEqual(["board Person", "owner Person", "owner2 Person"]);
    expect(r.funds[1].report.totals).toMatchObject({ outstanding: 150, d1_30: 150 });
  });

  it("follows the fund filter and can age by unit", async () => {
    const f = await call("aging", { asOf: "2026-12-04", fundId: RES });
    expect(f.funds.map((x: any) => x.fundId)).toEqual([RES]);
    const u = await call("aging", { asOf: "2026-12-04", by: "unit", fundId: OP });
    expect(u.funds[0].report.rows.map((x: any) => [x.memberName, x.outstanding])).toEqual([["Unit 12", 180], ["Unit 14", 60]]);
    expect(await status(call("aging", { by: "street" }))).toBe(400);
  });

  it("answers CSV through toCsv", async () => {
    const csv = await call("aging", { asOf: "2026-12-04", format: "csv" });
    expect(state.headers["Content-Type"]).toMatch(/text\/csv/);
    const lines = String(csv).trim().split(/\r?\n/);
    expect(lines[0]).toBe("Fund,Household,Current,1-30,31-60,61-90,90+,Outstanding,Oldest due");
    expect(lines.some((l) => l.startsWith("Reserve,owner Person"))).toBe(true);
  });
});

describe("GET receivables/statement", () => {
  it("carries the pay link for staff who may record payments, and none for staff who only read (spec-pay-link §8.2)", async () => {
    const owes = await call("statement", { memberId: "m-owner" });
    expect(owes.payLink).toMatchObject({ code: "K7M2-QX9R-4T" });
    statementPayLink.mockClear();
    state.readOnly = true;
    expect((await call("statement", { memberId: "m-owner" })).payLink ?? null).toBeNull();
    expect(statementPayLink).not.toHaveBeenCalled();
  });

  const span = { from: "2026-01-01", to: "2026-12-04" };

  it("a unit for staff: every member's charges, payments with their method and reference, by fund; one batch", async () => {
    const r = await call("statement", { unitId: "u-12", ...span });
    oneBatch();
    expect(r.subject).toEqual({ kind: "unit", id: "u-12", name: "Unit 12" });
    const labels = r.statement.lines.map((l: any) => l.label).join("|");
    expect(labels).toContain("1042");
    expect(labels).toContain("Charge c3");
    expect(labels).not.toContain("Charge c4");
    expect(labels).not.toContain("Charge c6");
    expect(r.fundNames[RES]).toBe("Reserve");
    expect(r.operatingFundId).toBe(OP);
    // 100 + 200 + 80 + 30 charged, 50 + 30 paid, 20 held as credit.
    expect(r.statement.closing).toBe(41000 - 8000 - 2000);
    expect(r.statement.creditCents).toBe(2000);
  });

  it("a household for staff", async () => {
    const r = await call("statement", { memberId: "m-owner2", ...span });
    expect(r.subject).toMatchObject({ kind: "member", name: "owner2 Person" });
    expect(r.statement.lines.map((l: any) => l.label)).toEqual(["Charge c3"]);
  });

  it("an owner gets their own with no subject, and never another household's", async () => {
    as("owner");
    const r = await call("statement", span);
    oneBatch();
    expect(r.subject).toMatchObject({ kind: "member", id: "m-owner" });
    expect(r.statement.lines.map((l: any) => l.label).join("|")).not.toContain("c3");
    expect(r.statement.lines.length).toBeGreaterThan(0);
    expect(await status(call("statement", { memberId: "m-owner2", ...span }))).toBe(403);
    expect((await call("statement", { memberId: "m-owner", ...span })).subject.id).toBe("m-owner");
  });

  it("an owner on a unit sees only their own charges and credit there", async () => {
    as("owner");
    const r = await call("statement", { unitId: "u-12", ...span });
    expect(r.statement.lines.map((l: any) => l.chargeId).filter(Boolean).every((id: string) => ["c1", "c2", "c5"].includes(id))).toBe(true);
    expect(r.statement.lines.map((l: any) => l.label).join("|")).not.toContain("c3");
    expect(r.statement.creditCents).toBe(2000);
  });

  it("an owner's statement up to today carries the balance lines; a past period and a staff read do not", async () => {
    as("owner");
    const r = await call("statement", {});
    expect(r.balance.postedCents).toBe(r.statement.closing + r.statement.creditCents);
    expect((await call("statement", { from: "2020-01-01", to: "2020-12-31" })).balance).toBeUndefined();
    as("admin");
    expect((await call("statement", { memberId: "m-owner2" })).balance).toBeUndefined();
  });

  it("a manager without billing gets their own statement only; staff need a subject; other communities' ids are 404", async () => {
    as("plain");
    expect((await call("statement", span)).statement.lines).toEqual([]);
    expect(await status(call("statement", { memberId: "m-owner", ...span }))).toBe(403);
    as("admin");
    expect(await status(call("statement", span))).toBe(400);
    expect(await status(call("statement", { unitId: "u-x", ...span }))).toBe(404);
    expect(await status(call("statement", { memberId: "m-x", ...span }))).toBe(404);
    expect(await status(call("statement", { memberId: "m-owner", from: "2026-12-05", to: "2026-12-01" }))).toBe(400);
  });
});

describe("statement and aging agree", () => {
  it("a charge paid before payments had allocation rows shows that payment, so the closing matches aging", async () => {
    // c7: $120 billed, $120 paid in the old way (amount_paid, no allocation row).
    state.db.payment_requests.push({
      id: "c7", organization: ORG, title: "Charge c7", request_type: "monthly_dues", fund: null, unit: "u-14", member: "m-board",
      amount: "120.00", amount_paid: "120.00", amount_remaining: "0.00", due_date: "2026-03-01", paid_at: "2026-03-04T12:00:00.000Z",
      date_created: "2026-02-01T00:00:00.000Z", status: "paid",
    });
    // c4 is posted but due after the end date: the statement counts it from the day it posted, as aging does.
    const r = await call("statement", { memberId: "m-board", from: "2026-01-01", to: "2026-12-04" });
    const paid = r.statement.lines.find((l: any) => l.chargeId === "c7" && l.kind === "payment");
    expect(paid).toMatchObject({ date: "2026-03-04", amountCents: -12000, label: "Paid toward Charge c7" });
    expect(r.statement.closing).toBe(6000);
    const aging = await call("aging", { asOf: "2026-12-04" });
    const row = aging.funds[0].report.rows.find((x: any) => x.memberName === "board Person");
    expect(row.outstanding).toBe(60);
    expect(row.current).toBe(60);
  });
});

describe("GET receivables/people", () => {
  it("every household not archived and every unit, names only, for any receivables reader; one batch", async () => {
    state.db.hoa_members.push({ id: "m-gone", user: null, organization: ORG, status: "archived", first_name: "gone", last_name: "Person" });
    as("billing");
    const r = await call("people");
    oneBatch();
    expect(r.households.map((h: any) => h.id)).toContain("m-owner");
    expect(r.households.map((h: any) => h.id)).not.toContain("m-gone");
    expect(Object.keys(r.households[0]).sort()).toEqual(["id", "name"]);
    expect(r.units).toEqual([{ id: "u-12", unitNumber: "12" }, { id: "u-14", unitNumber: "14" }]);
  });
});
