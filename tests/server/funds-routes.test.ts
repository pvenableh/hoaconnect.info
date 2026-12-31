/**
 * The funds settings routes (docs/spec-funds.md §3, §4, Q1, Q8): who sees
 * what, admin-only management, a closed fund stays closed, Operating cannot be
 * closed, closing waits for open charges, names are unique among active funds,
 * the lazy Operating seed, and the ledger entries (visibility follows
 * `owner_visible`). Against a small in-memory community; the memberships are
 * read as the routes read them, so the gates are the real ones.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RELATIONS, readSpec, ev } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

const ORG = "org-1";
const OTHER = "org-2";
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OP = U(1), RES = U(2), POOL = U(3), OLD = U(4), THEIRS = U(5), HIDDEN = U(6);

Object.assign(RELATIONS, {
  payment_allocations: { member: "hoa_members", transaction: "payment_transactions" },
  payout_accounts: { bank_account: "bank_accounts" },
});

const ROLE_ADMIN = "role-admin";
const ROLE_PM = "role-pm";
const WHO = {
  admin: { userId: "uA", role: ROLE_ADMIN, term: false },
  board: { userId: "uB", role: null, term: true },
  manager: { userId: "uM", role: ROLE_PM, term: false, grants: { projects: true } },
  owner: { userId: "uO", role: null, term: false },
  pending: { userId: "uP", role: null, term: false, status: "pending" },
  outsider: { userId: "uX", role: null, term: false, none: true },
} as Record<string, any>;

const state: any = { who: "admin", db: {}, ledger: [], failLedger: false, requests: [], bankMissing: false };

function seed() {
  const members = Object.entries(WHO)
    .filter(([, w]) => !w.none)
    .map(([k, w]) => ({
      id: `m-${k}`, user: w.userId, organization: ORG, status: w.status ?? "active", role: w.role, first_name: k, last_name: "Person",
      email: null, manager_permissions: w.grants ?? null,
      board_member_terms: w.term ? [{ title: "director", status: "published", term_start: null, term_end: null }] : [],
    }));
  const fund = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, status: "active", opening_balance: "0.00", opening_balance_date: null, owner_visible: true, purpose: null,
    target_amount: null, project: null, sort: null, ...extra,
  });
  return {
    hoa_members: members,
    hoa_organizations: [{ id: ORG, name: "Oak HOA", opening_balance: "1000.00", opening_balance_date: "2026-01-01", modules: { finance_level: "track" } }, { id: OTHER, name: "Elm" }],
    hoa_projects: [{ id: U(50), organization: ORG }, { id: U(51), organization: OTHER }],
    finance_funds: [
      fund(OP, { name: "Operating", kind: "operating", opening_balance: "1000.00", sort: 0 }),
      fund(RES, { name: "Reserve", kind: "reserve", sort: 1, target_amount: "10000.00", purpose: "Roof" }),
      fund(POOL, { name: "Pool", kind: "special_assessment", sort: 2 }),
      fund(HIDDEN, { name: "Hidden", kind: "other", owner_visible: false, sort: 3 }),
      fund(OLD, { name: "Old", kind: "other", status: "closed", sort: 4 }),
      { ...fund(THEIRS, { name: "Operating", kind: "operating" }), organization: OTHER },
    ],
    payment_allocations: [
      { id: "a1", organization: ORG, fund: RES, member: "m-owner", payment_request: "c1", kind: "payment", amount: "300.00", date: "2026-03-05" },
      { id: "a2", organization: ORG, fund: OP, member: "m-owner", payment_request: "c2", kind: "payment", amount: "200.00", date: "2026-03-20" },
      { id: "a3", organization: ORG, fund: POOL, member: "m-board", payment_request: "c3", kind: "payment", amount: "150.00", date: "2026-04-02" },
      { id: "a-x", organization: OTHER, fund: THEIRS, member: null, payment_request: null, kind: "payment", amount: "999.00", date: "2026-03-01" },
    ],
    payment_expenses: [
      { id: "e1", organization: ORG, fund: null, status: "paid", title: "Mowing", vendor: "Lawn Co", amount: "100.00", paid_date: "2026-03-10" },
      { id: "e2", organization: ORG, fund: POOL, status: "paid", title: "Pump", vendor: "Pool Co", amount: "50.00", paid_date: "2026-04-10" },
      { id: "e3", organization: ORG, fund: null, status: "approved", title: "Not paid yet", vendor: null, amount: "70.00", paid_date: null },
    ],
    fund_transfers: [
      { id: "t1", organization: ORG, from_fund: OP, to_fund: RES, amount: "40.00", status: "done", date: "2026-04-15", reason: "Annual" },
      { id: "t2", organization: ORG, from_fund: OP, to_fund: HIDDEN, amount: "5.00", status: "done", date: "2026-04-16", reason: "Quiet" },
      { id: "t3", organization: ORG, from_fund: OP, to_fund: RES, amount: "9.00", status: "proposed", date: null, reason: "Later" },
    ],
    payment_requests: [{ id: "open-1", organization: ORG, fund: POOL, status: "active" }, { id: "paid-1", organization: ORG, fund: RES, status: "paid" }],
  } as Record<string, any[]>;
}

let routes: Record<string, (e: any) => Promise<any>>;
let counter = 100;

function request(op: any): any {
  const db = state.db;
  state.requests.push(`${op.cmd}:${op.collection}`);
  const table = (db[op.collection] ??= []);
  if (op.cmd === "read") return readSpec(db, { collection: op.collection, ...op.query });
  if (op.cmd === "create" || op.cmd === "createMany") {
    const made = (op.cmd === "create" ? [op.data] : op.data).map((d: any) => {
      const row = { id: U(++counter), date_created: "2026-12-01T00:00:00.000Z", ...d };
      if (op.collection === "finance_funds") row.user_created = "app-token-user";
      table.push(row);
      return row;
    });
    return op.cmd === "create" ? made[0] : made;
  }
  if (op.cmd === "update") {
    const row = table.find((r: any) => r.id === op.id);
    Object.assign(row, op.data);
    return { ...row };
  }
  throw new Error(`unexpected ${op.cmd}`);
}

beforeAll(async () => {
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("getRouterParam", (e: any, n: string) => e.__params[n]);
  vi.stubGlobal("requireUserSession", async () => {
    if (state.who === "nobody") throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: WHO[state.who].userId, first_name: state.who, last_name: "Person" } };
  });
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => request(op) }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    state.requests.push("batch");
    // Before `pnpm create:bank`, Directus refuses the bank collections and fields.
    // The loan collections came after the bank's, so a loan read is never the one refused here.
    if (state.bankMissing && Object.values(specs).some((s: any) => s.collection !== "hoa_loan_entries" && (s.collection.startsWith("bank_") || (s.fields ?? []).some((f: string) => /(^|_)account$|source/.test(f))))) {
      throw Object.assign(new Error("forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });
    }
    return Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, readSpec(state.db, s)]));
  });
  vi.stubGlobal("moneyLimit", (e: any, fallback: number, max = 1000) => {
    const n = Number(e.__query.limit);
    return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback;
  });
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === ROLE_ADMIN);
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === ROLE_PM);
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("moneyAccessFrom", access.moneyAccessFrom);
  vi.stubGlobal("orgHatsFrom", access.orgHatsFrom);
  const approvals = await import("#core/server/utils/money-approvals");
  vi.stubGlobal("orgMembersSpec", approvals.orgMembersSpec);
  vi.stubGlobal("seatsOfMembers", approvals.seatsOfMembers);
  const createAs = await import("#core/server/utils/create-as");
  vi.stubGlobal("createAs", createAs.createAs);
  vi.stubGlobal("assertProjectInOrg", async (org: string, id: string | null | undefined) => {
    if (id && !state.db.hoa_projects.some((p: any) => p.id === id && p.organization === org)) throw Object.assign(new Error("That project isn't in this community."), { statusCode: 400 });
  });
  vi.stubGlobal("orgName", async () => "Oak HOA");
  vi.stubGlobal("ledgerActorFor", async (_o: string, u: any) => ({ userId: u.id, name: `${u.first_name} ${u.last_name}`, email: null }));
  vi.stubGlobal("writeAuditEntry", async (entry: any) => {
    if (state.failLedger) throw new Error("ledger down");
    state.ledger.push(entry);
    return "led-1";
  });
  const addons = await import("#core/server/utils/addons");
  for (const k of ["requireModule", "orgGateSpecs", "rememberOrgGate"] as const) vi.stubGlobal(k, addons[k]);
  const funds = await import("#core/server/utils/funds");
  for (const [k, v] of Object.entries(funds)) vi.stubGlobal(k, v);
  const load = async (p: string) => (await import(/* @vite-ignore */ p)).default;
  routes = {
    list: await load("#core/server/api/org/funds/index.get"),
    create: await load("#core/server/api/org/funds/index.post"),
    one: await load("#core/server/api/org/funds/[id].get"),
    patch: await load("#core/server/api/org/funds/[id].patch"),
  };
});

beforeEach(() => {
  state.who = "admin";
  state.db = seed();
  state.ledger = [];
  state.failLedger = false;
  state.requests = [];
  state.bankMissing = false;
  counter = 100;
});

const as = (w: string) => (state.who = w);
const list = (q: any = { orgId: ORG }) => routes.list!(ev({ query: q }));
const one = (id: string, q: any = {}) => routes.one!(ev({ query: { orgId: ORG, ...q }, params: { id } }));
const create = (fund: any, orgId = ORG) => routes.create!(ev({ body: { orgId, fund } }));
const patch = (id: string, fund: any, orgId = ORG) => routes.patch!(ev({ body: { orgId, fund }, params: { id } }));
const status = async (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);

describe("GET funds: where an owner is told each fund's money is kept (spec-fund-routing §7)", () => {
  const WITH = { text: "Kept with the operating account", dateLabel: null, date: null };
  const keptOf = (r: any) => Object.fromEntries(r.funds.map((f: any) => [f.id, f.keptIn]));

  /** Routed payouts: Reserve to its own savings account, Pool sent with Operating. */
  function routed(over: { accountStatus?: string } = {}) {
    const db = state.db;
    db.hoa_organizations[0].fund_routing = "routed";
    Object.assign(db.finance_funds.find((f: any) => f.id === RES), { payout_account: "pa-res" });
    db.bank_accounts = [{ id: "bank-res", organization: ORG, subtype: "savings", mask: "6789", name: "First Test Bank ••6789" }];
    const account = (id: string, extra: Record<string, unknown>) => ({
      id, organization: ORG, stripe_external_account_id: `ba_1${id}`, last4: "6789", routing_number: "110000000", bank_name: "First Test Bank", status: "active", is_default: false, bank_account: null, ...extra,
    });
    db.payout_accounts = [account("pa-op", { is_default: true }), account("pa-res", { bank_account: "bank-res", status: over.accountStatus ?? "active" })];
    const payout = (id: string, extra: Record<string, unknown>) => ({
      id, organization: ORG, route_key: `route:${id}`, stripe_payout_id: `po_${id}`, stripe_account: "acct_1", destination_last4: "6789", status: "paid", ...extra,
    });
    db.stripe_payouts = [
      payout("p1", { arrival_date: "2026-12-01", route_lines: [{ fund: RES, cents: 100 }] }),
      payout("p2", { arrival_date: "2026-12-08", route_lines: [{ fund: RES, cents: 200 }, { fund: OP, cents: 50 }] }),
      payout("p3", { arrival_date: "2026-12-11", status: "failed", route_lines: [{ fund: RES, cents: 300 }] }),
      payout("p4", { arrival_date: "2026-12-12", status: "in_transit", route_lines: [{ fund: RES, cents: 300 }] }),
      { ...payout("p5", { arrival_date: "2026-12-13", route_lines: [{ fund: RES, cents: 9 }] }), organization: OTHER },
    ];
  }

  /** No bank detail: apart from ids, amounts and the day, the answer holds no digit at all. */
  function expectNoBankDetail(r: any) {
    const json = JSON.stringify(r);
    expect(json).not.toMatch(/6789|110000000|First Test Bank|••|(ba|po|acct|btok)_|last4|bank_name|mask|stripe/);
    const words = JSON.stringify(r, (k, v) => (["id", "balance", "target", "progress", "date"].includes(k) ? undefined : v));
    expect(words).not.toMatch(/\d/);
    for (const f of r.funds) if (f.keptIn?.date) expect(f.keptIn.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }

  beforeEach(() => as("owner"));

  it("sweep (the default): a restricted fund stays with Operating until the board moves it, with the last done move", async () => {
    const r = await list();
    const swept = "Kept in the operating account until the board moves it";
    expect(keptOf(r)).toEqual({
      [OP]: { text: "Kept in the operating account", dateLabel: null, date: null },
      // t1 is done; the proposed t3 is not a move.
      [RES]: { text: swept, dateLabel: "last moved", date: "2026-04-15" },
      [POOL]: { text: swept, dateLabel: null, date: null },
      [OLD]: null,
    });
    expectNoBankDetail(r);
    expect(state.requests).toEqual(["batch"]);
  });

  it("routed: its own savings account and the last payout that arrived; a fund with no account goes with Operating", async () => {
    routed();
    const r = await list();
    expect(keptOf(r)).toEqual({
      [OP]: { text: "Kept in the operating account", dateLabel: "last arrived", date: "2026-12-08" },
      [RES]: { text: "Kept in its own savings account", dateLabel: "last arrived", date: "2026-12-08" },
      [POOL]: WITH,
      [OLD]: null,
    });
    expectNoBankDetail(r);
    expect(state.requests).toEqual(["batch", "batch"]);
  });

  it("routed: a failing account's fund reads as kept with Operating", async () => {
    routed({ accountStatus: "failing" });
    const r = await list();
    expect(keptOf(r)[RES]).toEqual(WITH);
    expectNoBankDetail(r);
  });

  it("is a read only, the demo included", async () => {
    state.db.hoa_organizations[0].is_demo = true;
    for (const setUp of [() => undefined, () => routed()]) {
      setUp();
      state.requests = [];
      const r = await list();
      expect(keptOf(r)[RES].text).toMatch(/^Kept in /);
      expect(state.requests.every((q: string) => q === "batch" || q.startsWith("read:"))).toBe(true);
    }
    expect(state.ledger).toEqual([]);
  });

  it("is the owner view's alone", async () => {
    routed();
    for (const w of ["admin", "board", "manager"]) {
      as(w);
      expect(JSON.stringify(await list())).not.toMatch(/keptIn/);
    }
  });
});

describe("GET funds: the view by caller (spec §3)", () => {
  it("books for an admin and a board seat: every fund of this community, with the breakdown", async () => {
    for (const w of ["admin", "board"]) {
      as(w);
      const r = await list();
      expect(r.viewer.view).toBe("books");
      expect(r.funds.map((f: any) => f.id)).toEqual([OP, RES, POOL, HIDDEN, OLD]);
      const op = r.funds.find((f: any) => f.id === OP);
      // 1000 opening + 200 in - 100 mowing - 45 out in transfers; the approved expense is committed, not cash.
      expect(op).toMatchObject({ opening: 1000, moneyIn: 200, moneyOut: 100, transfersOut: 45, balance: 1055 });
      expect(r.funds.find((f: any) => f.id === RES)).toMatchObject({ balance: 340, target: 10000, progress: 0.034 });
    }
  });

  it("books also say what Operating owes the other funds (less what Operating paid out for them)", async () => {
    const r = await list();
    expect(r.dueToFunds).toEqual(expect.arrayContaining([
      // The $40 "Annual" transfer was new money for Reserve: it settles nothing.
      expect.objectContaining({ from: OP, to: RES, toName: "Reserve", amount: 300 }),
      // 150 collected for Pool, less its 50 pump paid from the operating account.
      expect.objectContaining({ from: OP, to: POOL, amount: 100 }),
    ]));
  });

  it("a bank move settles what Operating holds and changes no balance, on the list and the fund's own page", async () => {
    Object.assign(state.db.fund_transfers.find((t: any) => t.id === "t1"), { kind: "bank_move" });
    const r = await list();
    expect(r.dueToFunds).toEqual(expect.arrayContaining([expect.objectContaining({ from: OP, to: RES, amount: 260 })]));
    expect(r.funds.find((f: any) => f.id === RES)).toMatchObject({ transfersIn: 0, balance: 300 });
    expect(r.funds.find((f: any) => f.id === OP)).toMatchObject({ transfersOut: 5, balance: 1095 });
  });

  it("owners get owner-visible funds only, with balance, target and progress and nothing of the books", async () => {
    as("owner");
    const r = await list();
    expect(r.viewer.view).toBe("owner");
    expect(r.funds.map((f: any) => f.id)).toEqual([OP, RES, POOL, OLD]);
    expect(r.funds[1]).toEqual({
      id: RES, name: "Reserve", kind: "reserve", status: "active", purpose: "Roof", balance: 340, target: 10000, progress: 0.034,
      keptIn: { text: "Kept in the operating account until the board moves it", dateLabel: "last moved", date: "2026-04-15" },
    });
    expect(r.dueToFunds).toBeUndefined();
    expect(JSON.stringify(r)).not.toMatch(/opening|moneyIn|member|Hidden/);
  });

  it("a manager with money:enter gets names for pickers, no figures", async () => {
    as("manager");
    const r = await list();
    expect(r.viewer.view).toBe("names");
    expect(r.funds[0]).toEqual({ id: OP, name: "Operating", kind: "operating", status: "active" });
    expect(JSON.stringify(r)).not.toMatch(/balance|opening/);
  });

  it("refuses a pending member, a stranger and a signed-out caller; answers nothing", async () => {
    as("pending");
    expect(await status(list())).toBe(403);
    as("outsider");
    expect(await status(list())).toBe(403);
    as("nobody");
    expect(await status(list())).toBe(401);
    as("admin");
    expect(await status(list({}))).toBe(400);
  });

  it("reads another community's funds as nothing: a caller who is not a member there is refused", async () => {
    expect(await status(list({ orgId: OTHER }))).toBe(403);
  });

  it("is one batch read for a community that has its funds; the books at Track add one for the bank holdings", async () => {
    as("owner");
    await list();
    expect(state.requests).toEqual(["batch"]);
    state.requests = [];
    as("admin");
    await list();
    expect(state.requests).toEqual(["batch", "batch"]);
    state.requests = [];
    state.db.hoa_organizations[0].modules = { finance_level: "track", bank_feed: false };
    await list();
    expect(state.requests).toEqual(["batch"]);
  });

  it("seeds Operating and Reserve for a community with no funds, never reading the org's old opening balance (Q10)", async () => {
    state.db.finance_funds = state.db.finance_funds.filter((f: any) => f.organization !== ORG);
    const r = await list();
    expect(r.funds.map((f: any) => f.name)).toEqual(["Operating", "Reserve"]);
    expect(r.funds[0]).toMatchObject({ kind: "operating", opening: 0, owner_visible: true });
    expect(state.requests).not.toContain("read:hoa_organizations");
    expect(state.db.finance_funds.filter((f: any) => f.organization === ORG)).toHaveLength(2);
  });

  it("seeds only Operating when funds exist but Operating does not", async () => {
    state.db.finance_funds = state.db.finance_funds.filter((f: any) => f.organization !== ORG || f.id === RES);
    await list();
    expect(state.db.finance_funds.filter((f: any) => f.organization === ORG).map((f: any) => f.kind).sort()).toEqual(["operating", "reserve"]);
  });
});

describe("GET funds/[id]: detail (Q1)", () => {
  it("books see every row, with the household on a payment", async () => {
    as("board");
    const r = await one(RES);
    expect(r.detail).toBe(true);
    expect(r.balance.balance).toBe(340);
    expect(r.rows.map((x: any) => x.type)).toEqual(["transfer_in", "allocation"]);
    expect(r.rows[1].member).toEqual({ id: "m-owner", name: "owner Person" });
  });

  it("Operating's detail includes expenses recorded with no fund", async () => {
    const r = await one(OP);
    expect(r.rows.map((x: any) => x.type).sort()).toEqual(["allocation", "expense", "transfer_out", "transfer_out"]);
  });

  it("an owner sees a reserve's balance and target but no rows", async () => {
    as("owner");
    const r = await one(RES);
    expect(r.detail).toBe(false);
    expect(r.rows).toEqual([]);
    expect(r.balance).toEqual({ balance: 340, target: 10000, progress: 0.034 });
  });

  it("an owner sees Operating and special-assessment detail with no household named", async () => {
    as("owner");
    const r = await one(OP);
    expect(r.detail).toBe(true);
    expect(r.rows.map((x: any) => x.type)).toContain("money_in_month");
    expect(r.rows.find((x: any) => x.type === "money_in_month")).toMatchObject({ date: "2026-03-01", amount: 200 });
    expect(JSON.stringify(r)).not.toMatch(/m-owner|member|payment_request|owner Person/);
    // A transfer into a fund owners cannot see does not name it.
    expect(r.rows.find((x: any) => x.type === "transfer_out" && x.amount === 5).otherFund).toBe("another fund");
    expect(r.rows.find((x: any) => x.type === "transfer_out" && x.amount === 40).otherFund).toBe("Reserve");
  });

  it("an owner gets 404 for a fund that is not owner-visible and for another community's fund", async () => {
    as("owner");
    expect(await status(one(HIDDEN))).toBe(404);
    expect(await status(one(THEIRS))).toBe(404);
  });

  it("a manager with money:enter is refused detail", async () => {
    as("manager");
    expect(await status(one(OP))).toBe(403);
  });

  it("pages the rows", async () => {
    const r = await one(OP, { limit: "2", offset: "1" });
    expect(r.total).toBe(4);
    expect(r.rows).toHaveLength(2);
  });
});

describe("POST funds: admin only (Q8)", () => {
  const body = { kind: "special_assessment", name: "Roof assessment", purpose: "The 2027 roof", target_amount: 40000 };

  it("an admin opens a fund: author set in a second write, ledger entry to owners", async () => {
    const r = await create(body);
    expect(r.fund).toMatchObject({ name: "Roof assessment", kind: "special_assessment", status: "active", owner_visible: true, opening_balance: 0, target_amount: 40000 });
    expect(state.db.finance_funds.find((f: any) => f.id === r.fund.id).user_created).toBe("uA");
    expect(r.recorded).toBe(true);
    expect(state.ledger).toHaveLength(1);
    expect(state.ledger[0]).toMatchObject({ event_type: "fund_opened", visibility: "owners", organization: ORG });
    expect(state.ledger[0].summary).toBe("admin Person opened the Roof assessment fund: The 2027 roof.");
  });

  it("a fund that is not owner-visible is recorded for the board only", async () => {
    await create({ ...body, owner_visible: false });
    expect(state.ledger[0].visibility).toBe("board");
  });

  it("a board seat, a manager, an owner and a stranger cannot open one, and nothing is written", async () => {
    for (const w of ["board", "manager", "owner", "outsider"]) {
      as(w);
      expect(await status(create(body))).toBe(403);
    }
    expect(state.db.finance_funds).toHaveLength(6);
    expect(state.ledger).toEqual([]);
  });

  it("refuses Operating, a duplicate active name, a foreign project and a bad body", async () => {
    expect(await status(create({ ...body, kind: "operating" }))).toBe(400);
    expect(await status(create({ ...body, name: " reserve " }))).toBe(409);
    expect(await status(create({ ...body, project: U(51) }))).toBe(400);
    expect(await status(create({ ...body, name: "" }))).toBe(400);
    expect(await status(create({ ...body, name: "x".repeat(81) }))).toBe(400);
    expect(await status(create({ ...body, org: "other" }))).toBe(400);
  });

  it("a closed fund's name is free again", async () => {
    expect(await status(create({ ...body, name: "Old" }))).toBe(200);
  });

  it("keeps the fund when the ledger write fails, and says so", async () => {
    state.failLedger = true;
    const r = await create(body);
    expect(r.recorded).toBe(false);
    expect(state.db.finance_funds.some((f: any) => f.name === "Roof assessment")).toBe(true);
  });
});

describe("PATCH funds/[id]", () => {
  it("an admin renames, retargets and sets the opening balance; no ledger entry", async () => {
    const r = await patch(RES, { name: "Roof Reserve", target_amount: 12000, opening_balance: 500, opening_balance_date: "2026-02-01", owner_visible: false });
    expect(r.fund).toMatchObject({ name: "Roof Reserve", target_amount: 12000, opening_balance: 500, owner_visible: false });
    expect(state.ledger).toEqual([]);
  });

  it("only an admin may change a fund", async () => {
    for (const w of ["board", "manager", "owner"]) {
      as(w);
      expect(await status(patch(RES, { name: "Nope" }))).toBe(403);
    }
    expect(state.db.finance_funds.find((f: any) => f.id === RES).name).toBe("Reserve");
  });

  it("refuses a name another active fund has, but not its own name", async () => {
    expect(await status(patch(RES, { name: "pool" }))).toBe(409);
    expect(await status(patch(RES, { name: "Reserve", purpose: "New" }))).toBe(200);
  });

  it("refuses kind, organization and any status but closed", async () => {
    expect(await status(patch(RES, { kind: "other" }))).toBe(400);
    expect(await status(patch(RES, { organization: OTHER }))).toBe(400);
    expect(await status(patch(RES, { status: "active" }))).toBe(400);
    expect(await status(patch(RES, {}))).toBe(400);
  });

  it("another community's fund is a 404 for this community's admin", async () => {
    expect(await status(patch(THEIRS, { name: "Mine now" }))).toBe(404);
    expect(state.db.finance_funds.find((f: any) => f.id === THEIRS).name).toBe("Operating");
  });

  it("closes a fund with no open charges: stamps who and when, and writes fund_closed with what it held", async () => {
    const r = await patch(RES, { status: "closed" });
    expect(r.fund.status).toBe("closed");
    const row = state.db.finance_funds.find((f: any) => f.id === RES);
    expect(row).toMatchObject({ status: "closed", closed_by: "uA" });
    expect(row.closed_at).toBeTruthy();
    expect(state.ledger[0]).toMatchObject({ event_type: "fund_closed", visibility: "owners", payload: expect.objectContaining({ balance: 340 }) });
    expect(state.ledger[0].summary).toBe("admin Person closed the Reserve fund with $340.00 left.");
  });

  it("a closed owner-hidden fund is recorded for the board only", async () => {
    await patch(HIDDEN, { status: "closed" });
    expect(state.ledger[0].visibility).toBe("board");
  });

  it("refuses to close a fund with open charges, and changes nothing", async () => {
    expect(await status(patch(POOL, { status: "closed" }))).toBe(409);
    expect(state.db.finance_funds.find((f: any) => f.id === POOL).status).toBe("active");
    expect(state.ledger).toEqual([]);
  });

  it("the Operating fund cannot be closed", async () => {
    expect(await status(patch(OP, { status: "closed" }))).toBe(409);
    expect(state.db.finance_funds.find((f: any) => f.id === OP).status).toBe("active");
  });

  it("a closed fund cannot be reopened or edited: the spec gives no way back", async () => {
    expect(await status(patch(OLD, { status: "active" }))).toBe(400);
    expect(await status(patch(OLD, { name: "Renamed" }))).toBe(409);
    expect(await status(patch(OLD, { status: "closed" }))).toBe(409);
    expect(state.db.finance_funds.find((f: any) => f.id === OLD)).toMatchObject({ status: "closed", name: "Old" });
  });
});

describe("the finance level (docs/spec-finance-levels.md §4, Q6, Decided 11)", () => {
  const setLevel = (level: string | undefined) => {
    state.db.hoa_organizations[0].modules = level ? { finance_level: level } : null;
  };

  it("writes answer 404 module_off below Track, after the role check; Track passes", async () => {
    for (const level of ["collect", "records", undefined]) {
      setLevel(level);
      as("admin");
      expect(await status(create({ kind: "reserve", name: "Roof" }))).toBe(404);
      expect(await status(patch(RES, { name: "Roof fund" }))).toBe(404);
      as("owner");
      expect(await status(create({ kind: "reserve", name: "Roof" }))).toBe(403);
    }
    setLevel("track");
    as("admin");
    expect(await status(create({ kind: "reserve", name: "Roof" }))).toBe(200);
  });

  it("GET funds below Track lists Operating alone, for books, names and owners", async () => {
    setLevel("collect");
    for (const w of ["admin", "manager", "owner"]) {
      as(w);
      const r = await list();
      expect(r.funds.map((f: any) => f.id)).toEqual([OP]);
      if (w === "admin") expect(r.dueToFunds).toEqual([]);
    }
  });

  it("resolveFund refuses a non-operating fund below Track, and still takes none or Operating", async () => {
    const { resolveFund } = await import("#core/server/utils/funds");
    expect(await resolveFund(ORG, RES, undefined, true)).toMatchObject({ id: RES });
    await expect(resolveFund(ORG, RES, undefined, false)).rejects.toMatchObject({ statusCode: 400 });
    expect(await resolveFund(ORG, OP, undefined, false)).toMatchObject({ id: OP });
    expect(await resolveFund(ORG, null, undefined, false)).toMatchObject({ id: OP });
  });
});

describe("GET funds: Operating owes Reserve follows the bank accounts (docs/spec-bank-accounts.md §4, §5)", () => {
  const PHASE_1 = async () => {
    state.db.hoa_organizations[0].modules = { finance_level: "track", bank_feed: false };
    const r = (await list()).dueToFunds;
    state.db.hoa_organizations[0].modules = { finance_level: "track" };
    return r;
  };
  const account = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, fund: null, status: "active", receives_payments: false, ...extra });

  afterEach(() => {
    process.env.RECEIVABLES_FIELDS = "0";
  });

  it("before the bank schema is applied: Phase 1's answer, not an error", async () => {
    const before = await PHASE_1();
    state.bankMissing = true;
    const r = await list();
    expect(r.dueToFunds).toEqual(before);
    expect(r.dueToFunds).toEqual(expect.arrayContaining([expect.objectContaining({ from: OP, to: RES, amount: 300 })]));
  });

  it("with accounts but none mapped to a fund: the same answer as Phase 1", async () => {
    const before = await PHASE_1();
    state.db.bank_accounts = [account("chk", { receives_payments: true }), account("sav", {}), account("card", { fund: RES, status: "hidden" })];
    state.db.bank_transactions = [{ id: "bt1", organization: ORG, account: "sav", match_kind: "expense", expense: "e2", deposit: null, removed_at: null }];
    expect((await list()).dueToFunds).toEqual(before);
  });

  it("a mapped reserve account: reserve money deposited there is not owed, and an expense paid from it is owed to Reserve", async () => {
    process.env.RECEIVABLES_FIELDS = "1";
    state.db.bank_accounts = [account("chk", { receives_payments: true }), account("sav", { fund: RES }), { ...account("theirs", { fund: RES }), organization: OTHER }];
    state.db.payment_deposits = [{ id: "dep1", organization: ORG, status: "closed", bank_account: "sav" }];
    state.db.payment_transactions = [{ id: "tx1", organization: ORG, deposit: "dep1", amount: "300.00" }];
    state.db.payment_allocations.find((a: any) => a.id === "a1").transaction = "tx1";
    state.db.bank_transactions = [
      // The pool pump was paid from the reserve account.
      { id: "bt1", organization: ORG, account: "sav", match_kind: "expense", expense: "e2", deposit: null, removed_at: null },
      // A row the bank removed no longer counts.
      { id: "bt2", organization: ORG, account: "sav", match_kind: "expense", expense: "e1", deposit: null, removed_at: "2026-12-02T00:00:00Z" },
    ];
    // The Operating → Reserve transfer was seen at the bank: chk to sav.
    Object.assign(state.db.fund_transfers.find((t: any) => t.id === "t1"), { source: "bank_pair", kind: "bank_move", from_account: "chk", to_account: "sav" });
    const r = await list();
    const due = Object.fromEntries(r.dueToFunds.map((d: any) => [`${d.fromName}>${d.toName}`, d.amount]));
    // The 300 for Reserve sits in Reserve savings; Operating already sent it 40 more, so Reserve owes Operating 40.
    // Pool's 150 sits in Operating checking; its 50 pump came out of Reserve savings.
    expect(due).toEqual({ "Reserve>Operating": 40, "Operating>Pool": 150, "Pool>Reserve": 50 });
  });

  it("a deposit with no account of its own lands where its feed row was found; online money lands in the receiving account", async () => {
    process.env.RECEIVABLES_FIELDS = "1";
    state.db.bank_accounts = [account("chk", {}), account("sav", { fund: RES, receives_payments: true })];
    state.db.payment_deposits = [{ id: "dep1", organization: ORG, status: "closed", bank_account: null }];
    state.db.payment_transactions = [{ id: "tx3", organization: ORG, deposit: "dep1", amount: "150.00" }];
    state.db.payment_allocations.find((a: any) => a.id === "a3").transaction = "tx3";
    state.db.bank_transactions = [{ id: "bt1", organization: ORG, account: "chk", match_kind: "deposit", deposit: "dep1", expense: null, removed_at: null }];
    const r = await list();
    const due = Object.fromEntries(r.dueToFunds.map((d: any) => [`${d.fromName}>${d.toName}`, d.amount]));
    // a1 (300, Reserve) and a2 (200, Operating) were online: they landed in Reserve savings.
    // Reserve savings holds Operating's 200; the 40 Operating gave it is Reserve's. The mowing is Operating's own.
    expect(due).toEqual({ "Operating>Pool": 100, "Reserve>Operating": 200 });
  });
});
