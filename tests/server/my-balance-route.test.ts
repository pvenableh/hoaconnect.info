// GET /api/org/money/my-balance (docs/spec-payments-owner.md §5A.2, §5A.7): the
// caller's own, a representative only the managed unit, one batch, and the same
// figures as my-account and my-charges answer.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fundContext, todayDay, queryDay, queryId, queryText } from "#core/server/utils/receivables";

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const get = async (path: string) => (await import(path)).default as (e: any) => Promise<any>;
const route = await get("#core/server/api/org/money/my-balance.get");
const account = await get("#core/server/api/org/money/my-account.get");
const myCharges = await get("#core/server/api/org/money/my-charges/index.get");

const ORG = "org-1";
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
const owen = { id: "m-owen", organization: ORG, user: "u-owen", first_name: "Owen", last_name: "Lee", units: [{ unit_id: "u1" }, { unit_id: "u2" }] };
let TABLES: Record<string, Row[]>;
let batches: number;
let asked: string[];
let me: string;
let query: Row;

const charge = (id: string, over: Row) => ({ id, organization: ORG, status: "active", request_type: "monthly_dues", amount_paid: "0.00", title: id, member: owen, date_created: "2026-01-05T00:00:00.000Z", due_date: "2026-02-01", ...over });

beforeEach(() => {
  batches = 0;
  asked = [];
  me = "m-owen";
  query = { orgId: ORG };
  TABLES = {
    hoa_organizations: [{ id: ORG, name: "Oak Court" }],
    finance_funds: [{ id: "op", organization: ORG, kind: "operating", name: "Operating" }],
    hoa_members: [owen],
    hoa_member_units: [
      { member_id: owen, unit_id: u1, member_type: "owner", is_primary_unit: true },
      { member_id: owen, unit_id: u2, member_type: "owner" },
      { member_id: { id: "m-rita", organization: ORG }, unit_id: u1, member_type: "representative", can_manage_billing: true },
    ],
    payment_requests: [charge("c-1", { unit: u1, amount: "400.00" }), charge("c-2", { unit: u2, amount: "250.00" })],
    payment_allocations: [{ organization: ORG, member: owen, kind: "credit", amount: "40.00", date: "2026-03-01", payment_request: null }],
    payment_transactions: [{ id: "t", organization: ORG, member: owen, status: "pending", amount: "403.00", convenience_fee: "3.00", payment_request: "c-1", metadata: {}, date_created: "2026-03-02T00:00:00.000Z" }],
    payment_methods: [],
    money_approvals: [],
    quickbooks_links: [],
  };
  vi.stubGlobal("getQuery", () => query);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: "u-owen" }));
  vi.stubGlobal("requireMembership", async () => ({ memberId: me }));
  vi.stubGlobal("requireModule", vi.fn(async () => undefined));
  vi.stubGlobal("fundContext", fundContext);
  vi.stubGlobal("todayDay", todayDay);
  vi.stubGlobal("queryDay", queryDay);
  vi.stubGlobal("queryId", queryId);
  vi.stubGlobal("queryText", queryText);
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches++;
    asked.push(...Object.values(specs).map((s: any) => s.collection));
    return Object.fromEntries(
      Object.entries(specs).map(([k, s]) => [
        k,
        // my-charges names the caller by user id; the rows here carry the member object.
        (TABLES[s.collection] ?? []).filter((r) => match(r, s.filter)).map((r) => ({ ...r })),
      ]),
    );
  });
});

describe("my-balance", () => {
  it("answers the caller's three lines in one batch", async () => {
    const { balance } = await route({});
    expect(batches).toBe(1);
    expect(balance).toMatchObject({ postedCents: 65000, onItsWayCents: 40000, unappliedCents: 4000, leftCents: 21000 });
  });

  it("is the same figure as my account and the payments page", async () => {
    const { balance } = await route({});
    const same = ({ postedCents, onItsWayCents, unappliedCents, leftCents }: any) => ({ postedCents, onItsWayCents, unappliedCents, leftCents });
    expect(same((await account({})).balance)).toEqual(same(balance));
    expect(same((await myCharges({})).balance)).toEqual(same(balance));
  });

  it("a representative gets only the managed unit's, never the owner's credit", async () => {
    me = "m-rita";
    query = { orgId: ORG, payer: "m-owen" };
    const { balance } = await route({});
    expect(balance).toMatchObject({ postedCents: 40000, unappliedCents: 0, onItsWayCents: 40000, leftCents: 0 });
    query = { orgId: ORG, payer: "m-someone" };
    await expect(route({})).rejects.toMatchObject({ statusCode: 403 });
  });

  it("asks for the QuickBooks link inside the batch, and uses it only when it leads", async () => {
    TABLES.quickbooks_links = [{ id: "q", organization: ORG, mode: "quickbooks_leads", status: "live", cdc_since: "2026-03-05T00:00:00.000Z" }];
    TABLES.payment_requests.push(charge("c-qbo", { amount: "90.00", source: "quickbooks" }));
    const { balance } = await route({});
    expect(batches).toBe(1);
    expect(asked.filter((c) => c === "quickbooks_links")).toHaveLength(1);
    expect(balance).toMatchObject({ postedCents: 9000, onItsWayCents: 0, unappliedCents: 0, asOf: { source: "quickbooks", day: "2026-03-05" } });
    expect((await account({})).closingCents).toBe(9000);
  });
});
