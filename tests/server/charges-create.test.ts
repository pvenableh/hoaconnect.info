/**
 * POST /api/org/money/charges (docs/spec-funds.md §4, Q4, Q7): an admin (or,
 * for collection costs, the Treasurer: desk spec §19.5) makes
 * one charge, in a fund. A closed fund, another community's fund and a member
 * of another community are refused before anything is written; no fund lands
 * in Operating; a late fee always does.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const F = { op: uuid(901), res: uuid(902), closed: uuid(903), theirs: uuid(904) };
const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let moduleOff = false;
let post: (e: any) => Promise<any>;

const db = (): Db => ({
  ...seed(),
  finance_funds: [
    { id: F.op, organization: ORG, name: "Operating", kind: "operating", status: "active" },
    { id: F.res, organization: ORG, name: "Reserve", kind: "reserve", status: "active" },
    { id: F.closed, organization: ORG, name: "Old pool", kind: "other", status: "closed" },
    { id: F.theirs, organization: OTHER, name: "Reserve", kind: "reserve", status: "active" },
  ],
  payment_requests: [],
});
const CHARGE = { member: ID.memberBob, request_type: "assessment", title: "Roof", amount: 120, due_date: "2026-12-31" };
const call = (charge: Record<string, unknown> = {}, orgId = ORG) => post(ev({ body: { orgId, charge: { ...CHARGE, ...charge } } }));
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));
const charges = () => state.db.payment_requests!;

beforeAll(async () => {
  fake = stubGlobals(state);
  vi.stubGlobal("fundsOnFor", async () => true);
  vi.stubGlobal("requireAdminAccess", async (_e: unknown, org: string) => {
    if (!state.who.admin || org !== ORG) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: state.who.userId };
  });
  // The Treasurer's gate, run for real over the persona's admin flag and board office.
  const { boardTitleToActor } = await import("#core/shared/permissions");
  vi.stubGlobal("requireUserSession", async () => {
    if (!state.who.userId) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: state.who.userId } };
  });
  vi.stubGlobal("checkAdminAccess", async (_e: unknown, org: string) => ({ isAdmin: !!state.who.admin && org === ORG, userId: state.who.userId }));
  vi.stubGlobal("getBoardSeatActor", async (_e: unknown, org: string) => (org === ORG ? boardTitleToActor(state.who.office ?? null) : null));
  vi.stubGlobal("requireMoneyBill", (await import("#core/server/utils/money-access")).requireMoneyBill);
  vi.stubGlobal("requireModule", async () => {
    if (moduleOff) throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  vi.stubGlobal("resolveFund", (await import("#core/server/utils/funds")).resolveFund);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  vi.stubGlobal("numericMoney", (await import("#core/server/utils/money-access")).numericMoney);
  post = (await import("#core/server/api/org/money/charges/index.post")).default;
});

beforeEach(() => {
  moduleOff = false;
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
});

describe("POST /api/org/money/charges", () => {
  it("is for admins: 401 signed out, 403 for a resident and for another community's admin", async () => {
    state.who = PERSONAS.nobody;
    await expect(call()).rejects.toMatchObject({ statusCode: 401 });
    state.who = PERSONAS.owner;
    await expect(call()).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.admin;
    await expect(call({}, OTHER)).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toHaveLength(0);
  });

  it("puts the charge in the named open fund, authored as the admin", async () => {
    const made = await call({ fund: F.res });
    expect(made).toMatchObject({ amount: 120, fund: F.res });
    expect(charges()[0]).toMatchObject({ organization: ORG, member: ID.memberBob, fund: F.res, source: "manual", status: "active", amount_remaining: 120, user_created: ID.userAdmin });
  });

  it("lands in Operating when no fund is named", async () => {
    await call();
    expect(charges()[0]!.fund).toBe(F.op);
  });

  it("refuses a closed fund, another community's fund and an unknown one, writing nothing", async () => {
    for (const fund of [F.closed, F.theirs, uuid(999)]) await expect(call({ fund })).rejects.toMatchObject({ statusCode: 400 });
    expect(writes()).toHaveLength(0);
  });

  it("refuses a member of another community", async () => {
    await expect(call({ member: ID.memberOther })).rejects.toMatchObject({ statusCode: 400, message: "That member isn't in this community." });
    expect(writes()).toHaveLength(0);
  });

  it("puts a late fee in Operating whatever fund the form sent (Q4)", async () => {
    await call({ request_type: "late_fee", fund: F.res });
    expect(charges()[0]).toMatchObject({ request_type: "late_fee", fund: F.op });
  });

  it("needs a home from a member who owns or owned one, and only theirs (§17.2)", async () => {
    const [mine, sold, theirs] = [uuid(951), uuid(952), uuid(953)];
    state.db.hoa_units = [mine, sold, theirs].map((id, i) => ({ id, organization: ORG, unit_number: String(i + 7) }));
    state.db.hoa_member_units = [
      { id: "l1", member_id: ID.memberBob, unit_id: mine, member_type: "owner" },
      { id: "l2", member_id: ID.memberBob, unit_id: sold, member_type: "owner", end_date: "2025-01-01" },
    ];
    await expect(call()).rejects.toMatchObject({ statusCode: 400, message: "Pick the home." });
    await expect(call({ unit: theirs })).rejects.toMatchObject({ statusCode: 422, message: "Bob Diaz is not an owner of Unit 9." });
    expect(writes()).toHaveLength(0);
    await call({ unit: sold });
    expect(charges()[0]).toMatchObject({ unit: sold });
  });

  it("refuses a body it does not know and an amount that is not over zero", async () => {
    await expect(call({ amount: 0 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call({ amount_paid: 120 })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("collection costs: an admin or the Treasurer (desk spec §19.5)", () => {
  const COSTS = { request_type: "collection_cost", title: "Collection costs" };
  const treasurer: Who = { ...PERSONAS.board, office: "treasurer" };

  it("lets the Treasurer add them, into Operating, authored as the Treasurer", async () => {
    state.who = treasurer;
    await call(COSTS);
    expect(charges()).toEqual([expect.objectContaining({ request_type: "collection_cost", fund: F.op, status: "active", user_created: treasurer.userId })]);
  });

  it("lets the Treasurer post every other type too (§8, D-22; 4.6)", async () => {
    state.who = treasurer;
    for (const request_type of ["assessment", "monthly_dues", "late_fee", "other"]) {
      await expect(call({ request_type })).resolves.toBeTruthy();
    }
    expect(writes().filter((c) => c.op === "createItem" && c.collection === "payment_requests")).toHaveLength(4);
  });

  it("refuses another office, a resident and another community", async () => {
    state.who = { ...PERSONAS.board, office: "secretary" };
    await expect(call(COSTS)).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.owner;
    await expect(call(COSTS)).rejects.toMatchObject({ statusCode: 403 });
    state.who = treasurer;
    await expect(call(COSTS, OTHER)).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toHaveLength(0);
  });

  it("is behind the payments module and the QuickBooks lock, as other charges are", async () => {
    state.who = treasurer;
    moduleOff = true;
    await expect(call(COSTS)).rejects.toMatchObject({ statusCode: 404 });
    moduleOff = false;
    state.db.quickbooks_links = [{ id: "q", organization: ORG, status: "active", mode: "quickbooks_leads" }];
    const { resetAccountingLeadCache } = await import("#core/server/utils/quickbooks");
    resetAccountingLeadCache();
    await expect(call(COSTS)).rejects.toMatchObject({ statusCode: 409 });
    expect(writes()).toHaveLength(0);
  });
});
