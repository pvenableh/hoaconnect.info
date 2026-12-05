/**
 * The deposits routes (docs/spec-receivables.md §3, build step 7): list, open,
 * close and void. Who may (canRead, canRecord), the RECEIVABLES_FIELDS gate,
 * totals summed from the payments, `deposit_closed` written once and naming no
 * household, and that a closed deposit takes no payments (canAddToDeposit,
 * which payments/record checks; its own test covers the 409).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RELATIONS, readSpec, ev } from "./__fixtures__/ideas-db";
import { canAddToDeposit } from "#core/shared/receivables/deposits";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

const ORG = "org-1";
const ROLE_ADMIN = "role-admin";
const ROLE_PM = "role-pm";

Object.assign(RELATIONS, {
  hoa_members: { user: "directus_users" },
  payment_transactions: { member: "hoa_members", deposit: "payment_deposits" },
});

const WHO = {
  admin: { userId: "uA", role: ROLE_ADMIN },
  board: { userId: "uB", term: true },
  billing: { userId: "uM", role: ROLE_PM, grants: { billing: true } },
  plain: { userId: "uN", role: ROLE_PM, grants: { projects: true } },
  owner: { userId: "uO" },
} as Record<string, any>;

const state: any = { who: "admin", db: {}, writes: [], ledger: [], failLedger: false, requests: [] };

function seed() {
  const members = Object.entries(WHO).map(([k, w]) => ({
    id: `m-${k}`, user: w.userId, organization: ORG, status: "active", role: w.role ?? null, first_name: k, last_name: "Person",
    email: null, manager_permissions: w.grants ?? null,
    board_member_terms: w.term ? [{ title: "director", status: "published", term_start: null, term_end: null }] : [],
  }));
  const tx = (id: string, amount: string, deposit: string | null, extra: Record<string, unknown> = {}) => ({
    id, organization: ORG, member: "m-owner", status: "succeeded", amount, deposit, ...extra,
  });
  return {
    directus_users: Object.values(WHO).map((w) => ({ id: w.userId })),
    hoa_members: members,
    hoa_organizations: [{ id: ORG, modules: { finance_level: "collect" }, active_addons: null, is_demo: false, allocation_order: null }],
    finance_funds: [{ id: "f-op", organization: ORG, name: "Operating", kind: "operating", status: "active", sort: 0 }],
    payment_deposits: [
      { id: "d1", organization: ORG, status: "open", reference: "88", deposit_date: null, bank_total: null, date_created: "2026-12-01T00:00:00.000Z" },
      { id: "d2", organization: ORG, status: "open", reference: null, deposit_date: null, bank_total: null, date_created: "2026-12-02T00:00:00.000Z" },
      { id: "d3", organization: ORG, status: "closed", reference: "7", deposit_date: "2026-11-20", bank_total: "50.00", date_created: "2026-11-19T00:00:00.000Z" },
      { id: "d-x", organization: "org-2", status: "open", reference: null, deposit_date: null, bank_total: null, date_created: "2026-12-03T00:00:00.000Z" },
    ],
    payment_transactions: [
      tx("t1", "4000.00", "d1"),
      tx("t2", "310.00", "d1"),
      tx("t3", "20.00", "d1", { status: "failed" }),
      tx("t4", "50.00", "d3"),
      tx("t5", "9.00", null),
    ],
  } as Record<string, any[]>;
}

let routes: Record<string, (e: any) => Promise<any>>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("getRouterParam", (e: any, k: string) => e.__params[k]);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: WHO[state.who].userId, first_name: state.who, last_name: "Person" } }));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (cmd: any) => {
      state.requests.push(cmd.cmd);
      const rows = (state.db[cmd.collection] ??= []);
      if (cmd.cmd === "create") {
        const row = { id: `new-${rows.length + 1}`, ...cmd.data };
        rows.push(row);
        state.writes.push({ ...cmd });
        return row;
      }
      if (cmd.cmd === "update") {
        const row = rows.find((r: any) => r.id === cmd.id);
        Object.assign(row, cmd.data);
        state.writes.push({ ...cmd });
        return row;
      }
      return [];
    },
  }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) =>
    Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, readSpec(state.db, { ...s, limit: s.offset ? -1 : s.limit }).slice(s.offset ?? 0, s.offset ? s.offset + s.limit : undefined)])),
  );
  vi.stubGlobal("writeAuditEntry", async (entry: any) => {
    if (state.failLedger) throw new Error("ledger down");
    state.ledger.push(entry);
    return "e1";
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
  vi.stubGlobal("receivablesAccessFrom", billing.receivablesAccessFrom);
  vi.stubGlobal("requireReceivablesReadFrom", billing.requireReceivablesReadFrom);
  const addons = await import("#core/server/utils/addons");
  for (const k of ["requireModule", "rememberOrgGate"] as const) vi.stubGlobal(k, addons[k]);
  const util = await import("#core/server/utils/receivables");
  for (const [k, v] of Object.entries(util)) vi.stubGlobal(k, v);
  const load = async (p: string) => (await import(/* @vite-ignore */ p)).default;
  routes = {
    list: await load("#core/server/api/org/receivables/deposits/index.get"),
    open: await load("#core/server/api/org/receivables/deposits/index.post"),
    patch: await load("#core/server/api/org/receivables/deposits/[id].patch"),
  };
});

beforeEach(() => {
  process.env.RECEIVABLES_FIELDS = "1";
  state.who = "admin";
  state.db = seed();
  state.writes = [];
  state.ledger = [];
  state.failLedger = false;
  state.requests = [];
});
afterEach(() => {
  delete process.env.RECEIVABLES_FIELDS;
});

const as = (w: string) => (state.who = w);
const list = (query: any = {}) => routes.list!(ev({ query: { orgId: ORG, ...query } }));
const open = (body: any = {}) => routes.open!(ev({ body: { orgId: ORG, ...body } }));
const patch = (id: string, body: any) => routes.patch!(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const status = async (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);

describe("who may (§3)", () => {
  it("an admin, a board seat and a manager with billing list, open and close; everyone else is 403", async () => {
    for (const w of ["admin", "board", "billing"]) {
      as(w);
      expect(await status(list()), `${w} list`).toBe(200);
      expect(await status(open()), `${w} open`).toBe(200);
      expect(await status(patch("d2", { action: "void" })), `${w} void`).toBe(200);
      state.db = seed();
    }
    state.writes = [];
    for (const w of ["plain", "owner"]) {
      as(w);
      expect(await status(list()), `${w} list`).toBe(403);
      expect(await status(open()), `${w} open`).toBe(403);
      expect(await status(patch("d2", { action: "void" })), `${w} void`).toBe(403);
    }
    expect(state.writes).toHaveLength(0);
  });

  it("below Collect: a member gets 403, an admin 404", async () => {
    state.db.hoa_organizations[0].modules = { finance_level: "records" };
    as("owner");
    expect(await status(list())).toBe(403);
    as("admin");
    expect(await status(list())).toBe(404);
    expect(await status(open())).toBe(404);
  });
});

describe("before the schema is applied (RECEIVABLES_FIELDS unset)", () => {
  it("answers 409 to a permitted caller and writes nothing; a stranger still gets 403", async () => {
    delete process.env.RECEIVABLES_FIELDS;
    state.db.payment_deposits = undefined; // the collection does not exist
    expect(await status(list())).toBe(409);
    expect(await status(open())).toBe(409);
    expect(await status(patch("d1", { action: "void" }))).toBe(409);
    as("owner");
    expect(await status(list())).toBe(403);
    expect(state.writes).toHaveLength(0);
  });
});

describe("GET deposits", () => {
  it("newest first with count, summed total and the bank difference; failed rows and other communities left out", async () => {
    const r = await list();
    expect(r.deposits.map((d: any) => d.id)).toEqual(["d2", "d1", "d3"]);
    expect(r.deposits.find((d: any) => d.id === "d1")).toMatchObject({ status: "open", count: 2, total: 4310, bankTotal: null, difference: null, reference: "88" });
    expect(r.deposits.find((d: any) => d.id === "d3")).toMatchObject({ status: "closed", count: 1, total: 50, bankTotal: 50, difference: 0 });
    expect(r.deposits.find((d: any) => d.id === "d2")).toMatchObject({ count: 0, total: 0 });
  });

  it("filters by status and pages; a bad status is 400", async () => {
    expect((await list({ status: "closed" })).deposits.map((d: any) => d.id)).toEqual(["d3"]);
    const page = await list({ limit: 2 });
    expect(page.deposits).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    expect((await list({ limit: 2, offset: 2 })).deposits.map((d: any) => d.id)).toEqual(["d3"]);
    expect(await status(list({ status: "lost" }))).toBe(400);
  });
});

describe("open → record into it → close", () => {
  it("opens a deposit, authored by the caller, with no bank total", async () => {
    const r = await open({ reference: " 91 " });
    expect(r.deposit).toMatchObject({ status: "open", reference: "91" });
    const row = state.db.payment_deposits.find((d: any) => d.id === r.deposit.id);
    expect(row).toMatchObject({ organization: ORG, status: "open", opened_by: "uA" });
    expect(row.bank_total).toBeUndefined();
    expect(state.writes.map((w: any) => w.cmd)).toEqual(["create", "update"]); // create, then the author write
    expect(await status(open({ reference: "x".repeat(81) }))).toBe(400);
  });

  it("closing writes the deposit and one deposit_closed entry: count, total, bank difference, no household", async () => {
    const r = await patch("d1", { action: "close", depositDate: "2026-12-04", bankTotal: "4290.00", reference: "88" });
    expect(r.deposit).toMatchObject({ status: "closed", count: 2, total: 4310, bankTotal: 4290, difference: -20 });
    expect(r.summary).toBe("Deposit of 2 payments, $4,310.00, closed Dec 4 (slip 88); the bank total is $20.00 less.");
    expect(state.db.payment_deposits.find((d: any) => d.id === "d1")).toMatchObject({ status: "closed", deposit_date: "2026-12-04", bank_total: 4290, closed_by: "uA" });
    expect(state.ledger).toHaveLength(1);
    const e = state.ledger[0];
    expect(e).toMatchObject({ event_type: "deposit_closed", organization: ORG, visibility: "board" });
    expect(e.payload).toMatchObject({ deposit_id: "d1", count: 2, total: 4310, bank_total: 4290, difference: -20 });
    expect(JSON.stringify(e)).not.toMatch(/owner|m-owner/);
  });

  it("a closed deposit takes no more payments and cannot be closed or voided again", async () => {
    await patch("d1", { action: "close", depositDate: "2026-12-04" });
    expect(canAddToDeposit(state.db.payment_deposits.find((d: any) => d.id === "d1"))).toBe(false);
    expect(await status(patch("d1", { action: "close", depositDate: "2026-12-04" }))).toBe(409);
    expect(await status(patch("d1", { action: "void" }))).toBe(409);
    expect(state.ledger).toHaveLength(1);
  });

  it("closing without a bank total says nothing about a difference; a failed ledger write still closes", async () => {
    state.failLedger = true;
    const r = await patch("d1", { action: "close", depositDate: "2026-12-04" });
    expect(r.deposit).toMatchObject({ status: "closed", bankTotal: null, difference: null });
    expect(r.recorded).toBe(false);
    expect(r.recordError).toMatch(/ledger/);
  });

  it("refuses an empty deposit, a bad day or bank total, an unknown action and another community's deposit", async () => {
    expect(await status(patch("d2", { action: "close", depositDate: "2026-12-04" }))).toBe(409);
    expect(await status(patch("d1", { action: "close", depositDate: "yesterday" }))).toBe(400);
    expect(await status(patch("d1", { action: "close", depositDate: "2099-01-01" }))).toBe(400);
    expect(await status(patch("d1", { action: "close", bankTotal: "-1" }))).toBe(400);
    expect(await status(patch("d1", { action: "close", bankTotal: "1.234" }))).toBe(400);
    expect(await status(patch("d1", { action: "shred" }))).toBe(400);
    expect(await status(patch("d-x", { action: "void" }))).toBe(404);
    expect(state.ledger).toHaveLength(0);
  });
});

describe("void", () => {
  it("only while open and empty", async () => {
    expect(await status(patch("d1", { action: "void" }))).toBe(409);
    expect(await status(patch("d3", { action: "void" }))).toBe(409);
    expect((await patch("d2", { action: "void" })).deposit.status).toBe("void");
    expect(state.db.payment_deposits.find((d: any) => d.id === "d2").status).toBe("void");
  });
});
