// GET /api/org/money/my-account (docs/spec-payments-owner.md §5.1, §5.6): own
// household only, a representative only the managed unit, filters recompute the
// opening and running balance, and one batched read.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fundContext, todayDay, queryDay, queryId, queryText } from "#core/server/utils/receivables";

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const handler = (await import("#core/server/api/org/money/my-account.get")).default as (e: any) => Promise<any>;

const ORG = "org-1";
// Late in a year: the rows below fall on its first days, and a later day than today is not counted.
vi.setSystemTime(new Date("2026-12-30T15:00:00Z"));
const YEAR = new Date().getFullYear();
type Row = Record<string, any>;

function match(row: Row, filter: any): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([k, cond]: [string, any]) => {
    if (k === "_and") return cond.every((f: any) => match(row, f));
    const v = row[k];
    if (cond && typeof cond === "object" && !["_eq", "_neq", "_in", "_null"].some((op) => op in cond)) {
      return Array.isArray(v) ? v.some((x) => match(x, cond)) : v && typeof v === "object" ? match(v, cond) : false;
    }
    const scalar = v && typeof v === "object" ? v.id : v;
    if ("_eq" in cond) return scalar === cond._eq;
    if ("_neq" in cond) return scalar !== cond._neq;
    if ("_in" in cond) return cond._in.includes(scalar);
    if ("_null" in cond) return (scalar == null) === cond._null;
    return false;
  });
}

const u1 = { id: "u1", unit_number: "4B" };
const u2 = { id: "u2", unit_number: "12" };
const owen = { id: "m-owen", organization: ORG, first_name: "Owen", last_name: "Lee", units: [{ unit_id: "u1" }, { unit_id: "u2" }] };
let TABLES: Record<string, Row[]>;
let batches: number;
let me: string;
let query: Row;

const charge = (over: Row) => ({ organization: ORG, status: "active", request_type: "monthly_dues", amount_paid: "0.00", title: "Dues", ...over });

beforeEach(() => {
  batches = 0;
  me = "m-owen";
  query = { orgId: ORG };
  TABLES = {
    hoa_organizations: [{ id: ORG, name: "Oak Court", payments_test_mode: true }],
    finance_funds: [
      { id: "op", organization: ORG, kind: "operating", name: "Operating" },
      { id: "res", organization: ORG, kind: "reserve", name: "Reserve savings" },
    ],
    hoa_members: [{ id: "m-owen", organization: ORG, first_name: "Owen", last_name: "Lee" }],
    hoa_member_units: [
      { member_id: owen, unit_id: u1, member_type: "owner", is_primary_unit: true },
      { member_id: owen, unit_id: u2, member_type: "owner" },
      { member_id: { id: "m-rita", organization: ORG }, unit_id: u1, member_type: "representative", can_manage_billing: true },
    ],
    payment_requests: [
      charge({ id: "c-old", member: "m-owen", unit: u1, amount: "100.00", due_date: `${YEAR - 1}-12-01` }),
      charge({ id: "c-a", member: "m-owen", unit: u1, amount: "400.00", amount_paid: "400.00", due_date: `${YEAR}-01-01` }),
      charge({ id: "c-b", member: "m-owen", unit: u2, amount: "250.00", fund: { id: "res" }, due_date: `${YEAR}-01-02` }),
      charge({ id: "c-sofia", member: "m-sofia", amount: "999.00", due_date: `${YEAR}-01-01` }),
    ],
    payment_allocations: [
      { organization: ORG, member: "m-owen", id: "a1", kind: "payment", amount: "400.00", date: `${YEAR}-01-03`, payment_request: "c-a", transaction: { id: "t1", stripe_payment_method: "us_bank_account", stripe_payment_method_id: "pm1", last4: "6789", convenience_fee: "3.00" } },
      { organization: ORG, member: "m-owen", id: "a2", kind: "credit", amount: "40.00", date: `${YEAR}-01-03`, payment_request: null, transaction: { id: "t1", stripe_payment_method: "us_bank_account", stripe_payment_method_id: "pm1", last4: "6789", convenience_fee: "3.00" } },
    ],
    payment_methods: [{ organization: ORG, member: "m-owen", stripe_payment_method_id: "pm1", brand: "Chase" }],
    money_approvals: [],
    payment_transactions: [],
  };
  vi.stubGlobal("getQuery", () => query);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: "u" }));
  vi.stubGlobal("requireMembership", async () => ({ memberId: me }));
  vi.stubGlobal("requireModule", vi.fn(async () => undefined));
  vi.stubGlobal("fundContext", fundContext);
  vi.stubGlobal("todayDay", todayDay);
  vi.stubGlobal("queryDay", queryDay);
  vi.stubGlobal("queryId", queryId);
  vi.stubGlobal("queryText", queryText);
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches++;
    return Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, (TABLES[s.collection] ?? []).filter((r) => match(r, s.filter)).map((r) => ({ ...r }))]));
  });
});

describe("my-account", () => {
  it("answers the caller's own ledger in one batch, with the method and fee on a payment", async () => {
    const a = await handler({});
    expect(batches).toBe(1);
    expect(a.openingCents).toBe(10000);
    // $100 owed + $400 + $250, less $400 paid and $40 held.
    expect(a.closingCents).toBe(31000);
    expect(a.creditCents).toBe(4000);
    expect(a.lines.some((l: any) => l.chargeId === "c-sofia")).toBe(false);
    expect(a.lines.find((l: any) => l.kind === "payment")).toMatchObject({ methodLabel: "Chase ••6789", unitLabel: "Unit 4B", fundName: "Operating" });
    expect(a.lines.find((l: any) => l.kind === "fee")).toMatchObject({ feeCents: 300, amountCents: 0 });
    expect(a.units.map((u: any) => u.label)).toEqual(["Unit 4B", "Unit 12"].sort((x, y) => x.localeCompare(y, "en-US", { numeric: true })));
    expect(a.years).toEqual([YEAR, YEAR - 1]);
  });

  it("recomputes the opening and running balance for a fund and for a unit", async () => {
    query = { orgId: ORG, fundId: "res" };
    const fund = await handler({});
    expect([fund.openingCents, fund.closingCents]).toEqual([0, 25000]);
    expect(fund.lines.map((l: any) => [l.chargeId, l.balanceCents])).toEqual([["c-b", 25000]]);
    query = { orgId: ORG, unitId: "u1" };
    const unit = await handler({});
    expect([unit.openingCents, unit.closingCents]).toEqual([10000, 10000]);
  });

  it("gives a representative only the managed unit, never the credit", async () => {
    me = "m-rita";
    query = { orgId: ORG, payer: "m-owen" };
    const a = await handler({});
    expect(a.payer).toBe("m-owen");
    expect(a.lines.every((l: any) => l.chargeId === null ? l.kind === "fee" : ["c-old", "c-a"].includes(l.chargeId))).toBe(true);
    expect(a.closingCents).toBe(10000);
    expect(a.creditCents).toBe(0);
    expect(a.lines.some((l: any) => l.methodLabel?.includes("Chase"))).toBe(false);
  });

  it("refuses a payer the caller does not manage", async () => {
    query = { orgId: ORG, payer: "m-sofia" };
    await expect(handler({})).rejects.toMatchObject({ statusCode: 403 });
  });
});
