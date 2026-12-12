/**
 * Special assessments (docs/spec-funds.md §4, Q8): the preview is what publish
 * writes, line for line and cent for cent; publish is admin-only, refuses a
 * closed or non-special_assessment fund before any write, is idempotent on its
 * key, and the ledger entry names no household.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RELATIONS, readSpec, ev } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

const ORG = "org-1";
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const POOL = U(1), RES = U(2), OLD = U(3), THEIRS = U(4), OP = U(5);
const KEY = U(900);

Object.assign(RELATIONS, { hoa_member_units: { unit_id: "hoa_units", member_id: "hoa_members" } });

const state: any = { failCharges: false, admin: true, db: {}, ledger: [], failLedger: false, writes: [] as string[] };

const link = (member: string, unit: string, extra: Record<string, unknown> = {}) => ({
  member_id: member, unit_id: unit, status: "active", start_date: null, end_date: null, ownership_percentage: null, is_primary_unit: true, member_type: "owner", ...extra,
});

function seed() {
  const fund = (id: string, extra: Record<string, unknown>) => ({ id, organization: ORG, status: "active", owner_visible: true, sort: 0, opening_balance: "0.00", ...extra });
  return {
    hoa_organizations: [{ id: ORG, name: "Oak HOA" }],
    hoa_projects: [],
    hoa_members: ["ann", "bob", "cy", "dee"].map((n) => ({ id: `m-${n}`, organization: ORG, status: "active", first_name: n, last_name: "Household" })),
    hoa_units: [
      { id: "u1", organization: ORG, unit_number: "101", status: "active", voting_weight: 50 },
      { id: "u2", organization: ORG, unit_number: "102", status: "active", voting_weight: 30 },
      { id: "u3", organization: ORG, unit_number: "103", status: "active", voting_weight: 20 },
      { id: "u4", organization: ORG, unit_number: "104", status: "active", voting_weight: null },
    ],
    hoa_member_units: [
      link("m-ann", "u1", { ownership_percentage: 70 }),
      link("m-bob", "u1", { ownership_percentage: 30, is_primary_unit: false }),
      link("m-cy", "u2"),
      link("m-dee", "u3", { member_type: "tenant" }), // a tenant only: unit 103 has no owner to bill
    ],
    finance_funds: [
      fund(OP, { name: "Operating", kind: "operating" }),
      fund(RES, { name: "Reserve", kind: "reserve" }),
      fund(POOL, { name: "Pool", kind: "special_assessment" }),
      fund(OLD, { name: "Old", kind: "special_assessment", status: "closed" }),
      { ...fund(THEIRS, { name: "Theirs", kind: "special_assessment" }), organization: "org-2" },
    ],
    payment_requests: [],
  } as Record<string, any[]>;
}

let counter = 100;
function request(op: any): any {
  const db = state.db;
  const table = (db[op.collection] ??= []);
  if (op.cmd === "read") return readSpec(db, { collection: op.collection, ...op.query });
  state.writes.push(`${op.cmd}:${op.collection}`);
  if (op.cmd === "createMany" && op.collection === "payment_requests" && state.failCharges) throw new Error("directus down");
  // payment_requests.dedupe_key is unique (scripts/create-funds-dedupe-keys.ts); one create is all or nothing.
  if (op.cmd === "createMany" && op.collection === "payment_requests" && op.data.some((d: any) => d.dedupe_key && table.some((r: any) => r.dedupe_key === d.dedupe_key))) {
    throw Object.assign(new Error("unique"), { errors: [{ message: "unique", extensions: { code: "RECORD_NOT_UNIQUE" } }] });
  }
  if (op.cmd === "create" || op.cmd === "createMany") {
    const made = (op.cmd === "create" ? [op.data] : op.data).map((d: any) => {
      const row = { id: U(++counter), ...d };
      table.push(row);
      return row;
    });
    return op.cmd === "create" ? made[0] : made;
  }
  if (op.cmd === "update") return Object.assign(table.find((r: any) => r.id === op.id), op.data);
  if (op.cmd === "updateMany") return op.ids.map((id: string) => Object.assign(table.find((r: any) => r.id === id), op.data));
  if (op.cmd === "delete") {
    db[op.collection] = table.filter((r: any) => !op.ids.includes(r.id));
    return null;
  }
  throw new Error(`unexpected ${op.cmd}`);
}

let preview: (e: any) => Promise<any>;
let publish: (e: any) => Promise<any>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("fundsOnFor", async () => true);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "uA", first_name: "Ada", last_name: "Admin" } }));
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!state.admin) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: "uA" };
  });
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => request(op) }));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) =>
    Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, readSpec(state.db, s)])));
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  vi.stubGlobal("assertProjectInOrg", async () => undefined);
  vi.stubGlobal("orgName", async () => "Oak HOA");
  vi.stubGlobal("ledgerActorFor", async (_o: string, u: any) => ({ userId: u.id, name: `${u.first_name} ${u.last_name}`, email: null }));
  vi.stubGlobal("writeAuditEntry", async (entry: any) => {
    if (state.failLedger) throw new Error("ledger down");
    state.ledger.push(entry);
    return "led-1";
  });
  for (const mod of [await import("#core/server/utils/funds"), await import("#core/server/utils/fund-assessments")]) {
    for (const [k, v] of Object.entries(mod)) vi.stubGlobal(k, v);
  }
  const load = async (p: string) => (await import(/* @vite-ignore */ p)).default;
  preview = await load("#core/server/api/org/funds/assessments/preview.post");
  publish = await load("#core/server/api/org/funds/assessments/index.post");
});

beforeEach(() => {
  state.admin = true;
  state.failCharges = false;
  state.db = seed();
  state.ledger = [];
  state.failLedger = false;
  state.writes = [];
  counter = 100;
});

const PLAN = { purpose: "Roof replacement", totalAmount: 1000.01, split_method: "equal", co_owner_split: "primary", installments: [{ dueDate: "2027-01-15" }] };
const prev = (extra: Record<string, unknown> = {}) => preview(ev({ body: { orgId: ORG, ...PLAN, ...extra } }));
const pub = (extra: Record<string, unknown> = {}) => publish(ev({ body: { orgId: ORG, ...PLAN, key: KEY, fund: { name: "Roof" }, ...extra } }));
const status = async (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const written = () => state.db.payment_requests as any[];
const lineOf = (c: any) => [c.unit ?? c.unitId, c.member ?? c.memberId, c.due_date ?? c.dueDate, Math.round((c.amount ?? c.amountCents / 100) * 100)].join("|");

describe("preview equals publish", () => {
  it.each([
    ["equal", "primary", PLAN.installments],
    ["percent_interest", "ownership", [{ dueDate: "2027-01-15", share: 1 }, { dueDate: "2027-02-15", share: 2 }]],
    ["unit_rate", "primary", [{ dueDate: "2027-03-01" }, { dueDate: "2027-04-01" }, { dueDate: "2027-05-01" }]],
  ])("%s / %s: the same lines and the same cents", async (split_method, co_owner_split, installments) => {
    const p = await prev({ split_method, co_owner_split, installments });
    const before = state.writes.length;
    expect(before).toBe(0); // the preview wrote nothing
    const r = await pub({ split_method, co_owner_split, installments });
    expect(written().map(lineOf)).toEqual(p.plan.charges.map(lineOf));
    expect(r.created).toBe(p.plan.charges.length);
    expect(written().reduce((s, c) => s + Math.round(c.amount * 100), 0)).toBe(p.plan.totalCents);
    expect(p.totalMatches).toBe(true);
    expect(p.plan.totalCents).toBe(100001);
  });

  it("bills owners only, splits a shared unit by ownership, and lists the unit with no owner as unbilled", async () => {
    const p = await prev({ split_method: "percent_interest", co_owner_split: "ownership" });
    expect(p.plan.unbilledUnits.map((u: any) => u.unitNumber).sort()).toEqual(["103", "104"]);
    const u1 = p.plan.charges.filter((c: any) => c.unitId === "u1");
    expect(u1.map((c: any) => c.memberId)).toEqual(["m-ann", "m-bob"]);
    expect(u1.reduce((s: number, c: any) => s + c.amountCents, 0)).toBe(p.plan.perUnit.find((x: any) => x.unitId === "u1").cents);
  });

  it("refuses a percentage interest split while a billed home has none, naming it", async () => {
    state.db.hoa_units[0].voting_weight = null;
    await expect(prev({ split_method: "percent_interest" })).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining("Unit 101") });
    await expect(pub({ split_method: "percent_interest" })).rejects.toMatchObject({ statusCode: 422 });
    expect(state.writes).toEqual([]);
  });

  it("weighs by dues rate once the field is there, leaving out and listing a home with none", async () => {
    vi.stubEnv("DESK_FIELDS", "1");
    try {
      state.db.hoa_units[0].dues_rate = "300.00";
      const p = await prev({ split_method: "unit_rate" });
      expect(p.plan.perUnit.map((u: any) => [u.unitNumber, u.cents])).toEqual([["101", 100001]]);
      expect(p.plan.noRateUnits.map((u: any) => u.unitNumber)).toEqual(["102"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is admin-only in both routes", async () => {
    state.admin = false;
    expect(await status(prev())).toBe(403);
    expect(await status(pub())).toBe(403);
    expect(state.writes).toEqual([]);
  });
});

describe("publish", () => {
  it("opens a new special_assessment fund, writes the charges in it as assessments, and sets the author", async () => {
    const r = await pub();
    const fund = state.db.finance_funds.find((f: any) => f.id === r.fund.id);
    expect(fund).toMatchObject({ name: "Roof", kind: "special_assessment", organization: ORG, target_amount: 1000.01 });
    expect(written()).toHaveLength(2);
    for (const c of written()) {
      expect(c).toMatchObject({ organization: ORG, request_type: "assessment", source: "manual", source_id: KEY, fund: fund.id, status: "active", user_created: "uA" });
    }
    // One create and one author write for all the charges, not one per row.
    expect(state.writes.filter((w: string) => w === "createMany:payment_requests")).toHaveLength(1);
    expect(state.writes.filter((w: string) => w === "updateMany:payment_requests")).toHaveLength(1);
  });

  it("uses an open special_assessment fund of this community", async () => {
    const r = await pub({ fund: { id: POOL } });
    expect(r.fund.id).toBe(POOL);
    expect(written().every((c) => c.fund === POOL)).toBe(true);
    expect(state.writes).not.toContain("create:finance_funds");
  });

  it.each([
    ["a closed fund", { id: OLD }, 400, /closed/],
    ["a fund of another kind", { id: RES }, 400, /special assessment/],
    ["Operating", { id: OP }, 400, /special assessment/],
    ["another community's fund", { id: THEIRS }, 400, /isn't in this community/],
    ["a fund name already taken", { name: "pool" }, 409, /name/],
  ])("refuses %s before anything is written", async (_n, fund, code, msg) => {
    await expect(pub({ fund })).rejects.toMatchObject({ statusCode: code, message: expect.stringMatching(msg) });
    expect(state.writes).toEqual([]);
    expect(written()).toHaveLength(0);
    expect(state.ledger).toHaveLength(0);
  });

  it("is idempotent on its key: a repeat writes nothing more", async () => {
    const first = await pub();
    const writes = state.writes.length;
    const again = await pub();
    expect(again).toMatchObject({ replayed: true, created: first.created });
    expect(again.fund.id).toBe(first.fund.id);
    expect(state.writes.length).toBe(writes);
    expect(written()).toHaveLength(first.created);
    expect(state.ledger).toHaveLength(1);
  });

  it("two publishes at the same instant: one set of charges, one fund, the loser answers as a replay", async () => {
    vi.stubEnv("FUNDS_DEDUPE_KEYS", "1");
    try {
      const results = await Promise.all([pub(), pub()]);
      // Both passed the key check and wrote (a fund, then charges).
      expect(state.writes.filter((w: string) => w === "createMany:payment_requests")).toHaveLength(2);
      const won = results.find((r) => !r.replayed)!;
      const lost = results.find((r) => r.replayed)!;
      expect(lost).toMatchObject({ replayed: true, created: won.created });
      expect(lost.fund.id).toBe(won.fund.id);
      expect(written()).toHaveLength(won.created);
      expect(written().every((c: any) => c.dedupe_key === `assessment:${KEY}:${c.member}:${c.unit}:1`)).toBe(true);
      expect(state.db.finance_funds.filter((f: any) => f.name === "Roof")).toHaveLength(1);
      expect(state.ledger).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses a total that is not dollars and cents, and a body with extras", async () => {
    expect(await status(pub({ totalAmount: 10.005 }))).toBe(400);
    expect(await status(pub({ surprise: 1 }))).toBe(400);
    expect(await status(pub({ key: "nope" }))).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it("removes the fund it just opened when the charges fail, so a retry can reuse the name", async () => {
    state.failCharges = true;
    await expect(pub()).rejects.toThrow();
    expect(state.db.finance_funds.some((f: any) => f.name === "Roof")).toBe(false);
  });
});

describe("the ledger entry", () => {
  it("is for owners and names no household, unit or member", async () => {
    await pub({ split_method: "percent_interest", co_owner_split: "ownership", installments: [{ dueDate: "2027-01-15" }] });
    expect(state.ledger).toHaveLength(1);
    const entry = state.ledger[0];
    expect(entry).toMatchObject({ event_type: "special_assessment_published", visibility: "owners", organization: ORG });
    expect(entry.summary).toMatch(/^A \$1,000\.01 special assessment for Roof replacement, \$.* per unit, due Jan 15, 2027\.$/);
    const text = JSON.stringify(entry);
    for (const needle of ["Household", "ann", "bob", "cy", "m-", "u1", "unit_number", "Unit 1", "\"101\"", "\"102\""]) expect(text).not.toContain(needle);
    expect(entry.payload).toMatchObject({ total: 1000.01, unit_count: 2, purpose: "Roof replacement" });
  });

  it("states one figure when shares are equal and a range when they are not; a failed write does not undo the charges", async () => {
    await pub();
    expect(state.ledger[0].summary).toContain("$500.01 per unit");
    state.db = seed();
    state.ledger = [];
    await pub({ split_method: "percent_interest", co_owner_split: "ownership", key: U(901), fund: { name: "Roof 2" } });
    expect(state.ledger[0].summary).toMatch(/\$[\d,.]+ to \$[\d,.]+ per unit/);
    state.db = seed();
    state.failLedger = true;
    const r = await pub({ key: U(902) });
    expect(r.recorded).toBe(false);
    expect(written()).toHaveLength(2);
  });
});
