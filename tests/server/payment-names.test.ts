/**
 * Names on payments (docs/spec-bank-accounts.md §12): who may see and change
 * them, what changing a name keeps, and that a confirmed bank row stays with
 * its unit whatever happens to the name. In-memory Directus.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ev, readSpec, sdkMock } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const ORG = "org-1", OTHER = "org-2";
const WHO: Record<string, any> = {
  admin: { role: "role-admin" }, board: { term: true }, billing: { role: "role-pm", grants: { billing: true } }, owner: {}, outsider: { none: true },
};
const state: any = {};
const LLC = "Zelle payment from SUNRISE FLATS LLC 23274973682";

const tx = (id: string, o: any = {}) => ({
  id, organization: ORG, account: "a1", date: "2026-03-01", amount: "600.00", name: LLC, merchant: null, pending: false, removed_at: null, match_kind: "none", unit: null, vendor: null, party_by: null, party_at: null, ...o,
});
const seed = () => ({
  hoa_members: Object.entries(WHO).filter(([, w]) => !w.none).map(([k, w]) => ({
    id: `m-${k}`, user: `u-${k}`, organization: ORG, status: "active", role: w.role ?? null, first_name: k, last_name: "Person", email: null, manager_permissions: w.grants ?? null,
    board_member_terms: w.term ? [{ title: "director", status: "published", term_start: null, term_end: null }] : [],
  })),
  hoa_organizations: [{ id: ORG, name: "Oak", slug: "oak", is_demo: false, active_addons: {}, modules: { finance_level: state.level } }],
  hoa_units: [{ id: "u308", organization: ORG, unit_number: "308", status: "active" }, { id: "u202", organization: ORG, unit_number: "202", status: "active" }, { id: "x1", organization: OTHER, unit_number: "1", status: "active" }],
  hoa_vendors: [{ id: "v1", organization: ORG, company: "Vista Consulting LLC", name: null, status: "active" }],
  bank_accounts: [{ id: "a1", organization: ORG, name: "Checking", status: "active" }],
  bank_transactions: [tx("t1"), tx("t2", { date: "2026-04-01", name: "Zelle payment from Sunrise Flats LLC 24120847202" }), tx("t3", { name: "REMOTE ONLINE DEPOSIT # 1" }), tx("t4", { organization: OTHER })],
  payment_names: [],
});

function request(op: any): any {
  const names = op.collection === "payment_names" || (op.collection === "bank_transactions" && JSON.stringify([op.query?.fields, op.data]).match(/unit|party/));
  if (state.missing && names) throw Object.assign(new Error("forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });
  const table = (state.db[op.collection] ??= []);
  if (op.cmd === "read") return readSpec(state.db, { collection: op.collection, ...op.query });
  if (op.cmd === "create") {
    const row = { id: `n${table.length + 1}`, date_created: "2026-12-11T00:00:00Z", holds_title: false, start_date: null, end_date: null, unit: null, vendor: null, ...op.data };
    table.push(row);
    return row;
  }
  if (op.cmd === "update") return Object.assign(table.find((r: any) => r.id === op.id), op.data);
  throw new Error(`unexpected ${op.cmd}`);
}

const h: Record<string, (e: any) => Promise<any>> = {};
beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage ?? "error"), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("getRouterParam", (e: any, n: string) => e.__params[n]);
  vi.stubGlobal("requireUserSession", async () => {
    if (state.who === "nobody") throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: `u-${state.who}` } };
  });
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => request(op) }));
  vi.stubGlobal("readItemsBatch", (await import("#core/server/utils/directus-graphql")).readItemsBatchRest);
  vi.stubGlobal("useRuntimeConfig", () => ({ public: {} }));
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  const load = async (p: string) => (await import(/* @vite-ignore */ p)).default;
  h.list = await load("#core/server/api/org/payment-names/index.get");
  h.add = await load("#core/server/api/org/payment-names/index.post");
  h.patch = await load("#core/server/api/org/payment-names/[id].patch");
  h.party = await load("#core/server/api/org/bank/transactions/[id]/party.post");
  h.feed = await load("#core/server/api/org/bank/transactions/index.get");
});
beforeEach(() => {
  Object.assign(state, { who: "admin", level: "track", missing: false });
  state.db = seed();
});

const list = (q: any = {}) => h.list!(ev({ query: { orgId: ORG, ...q } }));
const add = (body: any) => h.add!(ev({ body: { orgId: ORG, unit: "u308", ...body } }));
const patch = (id: string, body: any) => h.patch!(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const party = (id: string, body: any) => h.party!(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const feed = async (q: any = {}) => Object.fromEntries((await h.feed!(ev({ query: { orgId: ORG, ...q } }))).transactions.map((t: any) => [t.id, t]));
const refused = (p: Promise<any>) => p.then(() => null, (e) => e.data?.reason ?? e.statusCode);

describe("who", () => {
  it("admins and the board; nobody else, and nothing is written", async () => {
    for (const who of ["admin", "board"]) {
      state.who = who;
      expect(await list()).toMatchObject({ canEdit: true, names: [] });
    }
    state.who = "nobody";
    expect(await refused(list())).toBe(401);
    for (const who of ["billing", "owner", "outsider"]) {
      state.who = who;
      for (const p of [list(), add({ name: "Sunrise Flats LLC" }), patch("n1", { action: "reopen" }), party("t1", { unit: "u308" })]) expect(await refused(p), who).toBe(403);
    }
    expect(state.db.payment_names).toEqual([]);
  });
  it("names can be recorded without the bank feed's level; matching a row needs it", async () => {
    state.db.hoa_organizations[0].modules.finance_level = "collect";
    await add({ name: "Sunrise Flats LLC", holds_title: true });
    expect((await list()).names).toHaveLength(1);
    expect(await refused(party("t1", { unit: "u308" }))).not.toBeNull();
  });
  it("another community's unit, row or name can't be used", async () => {
    expect(await refused(add({ unit: "x1", name: "Sunrise Flats LLC" }))).toBe("bad_party");
    expect(await refused(party("t4", { unit: "u308" }))).toBe("not_found");
    state.db.payment_names = [{ id: "n9", organization: OTHER, unit: "x1", name: "X Co Y", key: "x co y" }];
    expect(await refused(patch("n9", { action: "end", on: "2026-01-01" }))).toBe("not_found");
  });
});

describe("the list", () => {
  it("a unit can go by several names; the same one twice is refused", async () => {
    await add({ name: "Sunrise Flats LLC", holds_title: true, start_date: "2024-01-01" });
    await add({ name: "Oscar Lund" });
    expect(await refused(add({ name: "SUNRISE FLATS, L.L.C." }))).toBe("name_taken");
    expect(await refused(add({ name: "LLC" }))).toBe("bad_payment_name");
    expect(await refused(add({ name: "Both", vendor: "v1" }))).toBe("bad_party");
    const { names } = await list({ unit: "u308" });
    expect(names.map((n: any) => [n.name, n.holds_title, n.added_by, n.party.label])).toEqual([["Oscar Lund", false, "admin Person", "Unit 308"], ["Sunrise Flats LLC", true, "admin Person", "Unit 308"]]);
  });

  it("changing a name keeps the old one, ended, with who and when", async () => {
    await add({ name: "Sunrise Flats LLC", holds_title: true });
    state.who = "board";
    await patch("n1", { action: "change", name: "New Name LLC", on: "2027-06-01" });
    const { names } = await list();
    expect(names).toEqual([
      expect.objectContaining({ name: "New Name LLC", holds_title: true, start_date: "2027-06-01", end_date: null, added_by: "board Person" }),
      expect.objectContaining({ name: "Sunrise Flats LLC", holds_title: true, end_date: "2027-06-01", added_by: "admin Person", ended_by: "board Person" }),
    ]);
    expect(names[1].ended_at).toBeTruthy();
    expect(await refused(patch("n1", { action: "change", name: "Third LLC X", on: "2028-01-01" }))).toBe("name_ended");
  });

  it("a typo is fixed in place", async () => {
    await add({ name: "Sunrize Flats LLC" });
    await patch("n1", { action: "correct", name: "Sunrise Flats LLC" });
    expect(state.db.payment_names).toHaveLength(1);
    expect((await feed()).t1.suggestions).toMatchObject([{ kind: "unit", id: "u308", label: "Unit 308" }]);
  });

  it("end, put back, and dates that can't be", async () => {
    await add({ name: "Sunrise Flats LLC", start_date: "2025-01-01" });
    expect(await refused(patch("n1", { action: "end", on: "2024-12-31" }))).toBe("bad_day");
    expect(await refused(patch("n1", { action: "end" }))).toBe("bad_day");
    await patch("n1", { action: "end", on: "2026-03-15" });
    const f = await feed();
    expect(f.t1.suggestions).toHaveLength(1); // Mar 1, while it was used
    expect(f.t2.suggestions).toEqual([]); // Apr 1, after it ended
    await patch("n1", { action: "reopen" });
    expect((await feed()).t2.suggestions).toHaveLength(1);
    expect(await refused(patch("n1", { action: "delete" }))).toBe("bad_action");
  });
});

describe("a bank row", () => {
  it("is suggested, confirmed, and stays with its unit when the name changes or ends", async () => {
    await add({ name: "Sunrise Flats LLC" });
    expect((await feed()).t1).toMatchObject({ party: null, payee: "SUNRISE FLATS LLC", suggestions: [{ label: "Unit 308" }] });
    await party("t1", { unit: "u308" });
    await patch("n1", { action: "change", name: "New Name LLC", on: "2026-01-01" });
    const f = await feed();
    expect(f.t1).toMatchObject({ party: { kind: "unit", id: "u308", label: "Unit 308" }, suggestions: [], name: LLC });
    expect(f.t2.suggestions).toEqual([]);
    expect(Object.keys(await feed({ unit: "u308" }))).toEqual(["t1"]);
    expect(state.db.bank_transactions[0]).toMatchObject({ match_kind: "none", party_by: "u-admin" });
  });

  it("remembers the bank's wording once, so the next is suggested", async () => {
    expect(await party("t1", { unit: "u308", remember: true })).toEqual({ party: { kind: "unit", id: "u308", label: "Unit 308" }, remembered: "SUNRISE FLATS LLC" });
    expect((await feed()).t2.suggestions).toMatchObject([{ id: "u308" }]);
    expect((await party("t2", { unit: "u308", remember: true })).remembered).toBeNull();
    expect(state.db.payment_names).toHaveLength(1);
  });

  it("a row that names nobody can be matched but not remembered; clearing undoes it", async () => {
    expect(await party("t3", { vendor: "v1", remember: true })).toMatchObject({ party: { label: "Vista Consulting LLC" }, remembered: null });
    await party("t3", {});
    expect((await feed()).t3).toMatchObject({ party: null, payee: null, suggestions: [] });
    expect(state.db.bank_transactions[2].party_by).toBeNull();
  });

  it("two units with one name are both offered", async () => {
    await add({ name: "Sunrise Flats LLC" });
    await add({ name: "Sunrise Flats LLC", unit: "u202" });
    expect((await feed()).t1.suggestions.map((s: any) => s.label)).toEqual(["Unit 308", "Unit 202"]);
  });
});

it("before the records are applied: the feed reads as it did, and the names say so", async () => {
  state.missing = true;
  const r = await h.feed!(ev({ query: { orgId: ORG } }));
  expect(r.names).toBe(false);
  expect(r.transactions).toHaveLength(3);
  expect(r.transactions[0]).not.toHaveProperty("party");
  for (const p of [list(), add({ name: "Sunrise Flats LLC" }), party("t1", { unit: "u308" })]) expect(await refused(p)).toBe("names_not_available");
});
