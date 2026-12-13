/**
 * POST and PATCH /api/org/money/schedules (docs/spec-payments-desk.md §3.4),
 * with the Phase 4 schema gate on and off: admin or the Treasurer only,
 * QuickBooks leading refuses, closed funds and splits that cannot bill are
 * refused before any write, one batched read, and a replayed clientKey makes
 * nothing twice.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
let fundsOn = true;
vi.mock("#core/server/utils/funds", async (importOriginal) => ({ ...(await importOriginal<object>()), fundsOnFor: async () => fundsOn }));

const F = { op: uuid(901), res: uuid(902), closed: uuid(903), theirs: uuid(904) };
const U = { a: uuid(911), b: uuid(912), theirs: uuid(913) };
const KEY = uuid(950);
const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let post: (e: any) => Promise<any>;
let patch: (e: any) => Promise<any>;
let preview: (e: any) => Promise<any>;
let list: (e: any) => Promise<any>;
let batches = 0;

const db = (): Db => {
  const base = seed();
  base.hoa_members = base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: "role-admin" } : m));
  return {
    ...base,
    finance_funds: [
      { id: F.op, organization: ORG, name: "Operating", kind: "operating", status: "active" },
      { id: F.res, organization: ORG, name: "Reserve", kind: "reserve", status: "active" },
      { id: F.closed, organization: ORG, name: "Old pool", kind: "other", status: "closed" },
      { id: F.theirs, organization: OTHER, name: "Reserve", kind: "reserve", status: "active" },
    ],
    hoa_units: [
      { id: U.a, organization: ORG, unit_number: "2", voting_weight: "60", dues_rate: "300.00" },
      { id: U.b, organization: ORG, unit_number: "10", voting_weight: "40", dues_rate: "200.00" },
      { id: U.theirs, organization: OTHER, unit_number: "1" },
    ],
    hoa_member_units: [
      { id: 1, member_id: ID.memberAnn, unit_id: U.a, member_type: "owner", status: "published" },
      { id: 2, member_id: ID.memberBob, unit_id: U.b, member_type: "owner", status: "published" },
    ],
    payment_schedules: [],
    quickbooks_links: [],
  };
};

const GROUP = {
  title: "Monthly dues",
  who: { all: true },
  split_method: "equal",
  co_owner_split: "primary",
  cadence: "monthly",
  start_date: "2027-01-01",
  funds: [{ fundId: F.op, amount: 320 }],
};
const create = (group: Record<string, unknown> = {}, clientKey = KEY, orgId = ORG) =>
  post(ev({ body: { orgId, clientKey, group: { ...GROUP, ...group } } }));
const change = (id: string, body: Record<string, unknown>) => patch({ ...ev({ body: { orgId: ORG, ...body } }), __params: { id } });
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));
const rows = () => state.db.payment_schedules!;
const lead = () => state.db.quickbooks_links!.push({ id: "q-1", organization: ORG, mode: "quickbooks_leads", status: "connected" });

beforeAll(async () => {
  fake = stubGlobals(state);
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  vi.stubGlobal("requireModule", async () => undefined);
  const approvals = await import("#core/server/utils/money-approvals");
  vi.stubGlobal("orgMembersSpec", approvals.orgMembersSpec);
  vi.stubGlobal("seatsOfMembers", approvals.seatsOfMembers);
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("requireMoneyBillFrom", access.requireMoneyBillFrom);
  vi.stubGlobal("numericMoney", access.numericMoney);
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches++;
    const out: Record<string, any[]> = {};
    for (const [key, spec] of Object.entries(specs)) {
      out[key] = await (globalThis as any).getTypedDirectus().request({ op: "readItems", collection: spec.collection, query: { filter: spec.filter, fields: spec.fields } });
    }
    return out;
  });
  post = (await import("#core/server/api/org/money/schedules/index.post")).default;
  patch = (await import("#core/server/api/org/money/schedules/[id].patch")).default;
  preview = (await import("#core/server/api/org/money/schedules/preview.post")).default;
  vi.stubGlobal("requireMoneyRead", async () => ORG);
  vi.stubGlobal("requireMoneyReadFrom", access.requireMoneyReadFrom);
  vi.stubGlobal("moneyLimit", access.moneyLimit);
  list = (await import("#core/server/api/org/money/schedules/index.get")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  batches = 0;
  fundsOn = true;
  fake.reset();
});

describe("POST /api/org/money/schedules", () => {
  it("is for admins and the Treasurer: 401 signed out, 403 for a resident and another community", async () => {
    state.who = PERSONAS.nobody;
    await expect(create()).rejects.toMatchObject({ statusCode: 401 });
    state.who = PERSONAS.owner;
    await expect(create()).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.admin;
    await expect(create({}, KEY, OTHER)).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toHaveLength(0);
  });

  it("lets the Treasurer, and refuses every other board seat", async () => {
    state.who = PERSONAS.board; // memberAnn, Treasurer in the seed
    await expect(create()).resolves.toMatchObject({ replayed: false });
    state.db = db();
    for (const title of ["president", "secretary", "director"]) {
      state.db = db();
      state.db.hoa_board_members![0]!.title = title;
      state.who = { ...PERSONAS.board, office: title };
      await expect(create(), title).rejects.toMatchObject({ statusCode: 403, message: "Only an admin or the Treasurer can change what owners are billed." });
    }
  });

  it("makes one schedule per fund in one batched read, authored as the caller", async () => {
    const out = await create({ funds: [{ fundId: F.op, amount: 320 }, { fundId: F.res, amount: 80 }] });
    expect(batches).toBe(1);
    expect(out.schedules).toHaveLength(2);
    expect(rows().map((r) => [r.fund, r.amount, r.split_method, r.co_owner_split, r.schedule_group, r.created_by, r.user_created])).toEqual([
      [F.op, 320, "equal", "primary", KEY, ID.userAdmin, ID.userAdmin],
      [F.res, 80, "equal", "primary", KEY, ID.userAdmin, ID.userAdmin],
    ]);
  });

  it("answers a replayed clientKey with the first group and writes nothing", async () => {
    await create();
    fake.reset();
    const again = await create();
    expect(again.replayed).toBe(true);
    expect(again.schedules).toHaveLength(1);
    expect(writes()).toHaveLength(0);
    expect(rows()).toHaveLength(1);
  });

  it("two submits at once make one group (4.12)", async () => {
    const funds = [{ fundId: F.op, amount: 320 }, { fundId: F.res, amount: 80 }];
    const [a, b] = await Promise.all([create({ funds }), create({ funds })]);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(rows()).toHaveLength(2);
    expect(rows().map((r) => r.dedupe_key)).toEqual([`${KEY}:${F.op}`, `${KEY}:${F.res}`]);
    expect(b.schedules.map((s: any) => s.id).sort()).toEqual(a.schedules.map((s: any) => s.id).sort());
  });

  it("refuses while QuickBooks leads", async () => {
    lead();
    await expect(create()).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_leads" } });
    expect(writes()).toHaveLength(0);
  });

  it("refuses a closed fund, another community's fund and another community's home", async () => {
    for (const fundId of [F.closed, F.theirs]) await expect(create({ funds: [{ fundId, amount: 10 }] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(create({ who: { units: [U.theirs] } })).rejects.toMatchObject({ statusCode: 400 });
    await expect(create({ who: { member: ID.memberOther } })).rejects.toMatchObject({ statusCode: 400 });
    expect(writes()).toHaveLength(0);
  });

  it("keeps dues in Operating while the funds module is off (4.6)", async () => {
    fundsOn = false;
    await expect(create({ funds: [{ fundId: F.op, amount: 320 }, { fundId: F.res, amount: 80 }] })).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining("Operating") });
    expect(writes()).toHaveLength(0);
    await create({ funds: [{ fundId: F.op, amount: 400 }] });
    expect(rows()).toHaveLength(1);
  });

  it("refuses a split that cannot bill, naming the homes", async () => {
    state.db.hoa_units![1]!.voting_weight = null;
    await expect(create({ split_method: "percent_interest" })).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining("Unit 10") });
    state.db.hoa_units![0]!.dues_rate = null;
    state.db.hoa_units![1]!.dues_rate = null;
    await expect(create({ split_method: "unit_rate", funds: [{ fundId: F.op }] })).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining("Unit 2, Unit 10") });
    state.db.hoa_member_units = [];
    await expect(create()).rejects.toMatchObject({ statusCode: 422, data: { reason: "no_owner" } });
    expect(writes()).toHaveLength(0);
  });

  it("needs fund shares that add up under unit_rate", async () => {
    await expect(create({ split_method: "unit_rate", funds: [{ fundId: F.op, bps: 8000 }, { fundId: F.res, bps: 1000 }] })).rejects.toMatchObject({ statusCode: 400 });
    await create({ split_method: "unit_rate", funds: [{ fundId: F.op, bps: 8000 }, { fundId: F.res, bps: 2000 }] });
    expect(rows().map((r) => [r.amount, r.fund_share_bps, r.amount_source])).toEqual([[0, 8000, "per_unit_rate"], [0, 2000, "per_unit_rate"]]);
  });

  it("refuses a first month before the community's books start here", async () => {
    state.db.hoa_organizations = [{ id: ORG, books_start_date: "2027-01-01" }];
    await expect(create({ start_date: "2026-12-15" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "before_books" } });
    await expect(create({ start_date: "2027-01-01" })).resolves.toMatchObject({ replayed: false });
  });

  it("gives the funds ids in line order, the order rounding ties use", async () => {
    await create({ funds: [{ fundId: F.res, amount: 80 }, { fundId: F.op, amount: 320 }] });
    const [first, second] = rows();
    expect(first!.fund).toBe(F.res);
    expect(first!.id < second!.id).toBe(true);
  });
});

describe("POST /api/org/money/schedules/preview", () => {
  const ask = (group: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => preview(ev({ body: { orgId: ORG, group: { ...GROUP, ...group }, ...extra } }));

  it("answers the first run's charges per home and fund and writes nothing", async () => {
    const out = await ask({ funds: [{ fundId: F.op, amount: 320 }, { fundId: F.res, amount: 80 }] });
    expect(out.firstDue).toBe("2027-01-01");
    expect(out.plan.periods[0].totalCents).toBe(80000);
    expect(out.plan.periods[0].byFund).toEqual([{ fundId: F.op, cents: 64000 }, { fundId: F.res, cents: 16000 }]);
    expect(writes()).toHaveLength(0);
  });

  it("previews a change to a saved group from its next unbilled period", async () => {
    await create();
    rows()[0]!.last_generated_period = "2027-02";
    fake.reset();
    const out = await ask({ funds: [{ fundId: F.op, amount: 350 }] }, { scheduleId: rows()[0]!.id });
    expect(out.firstDue).toBe("2027-03-01");
    expect(out.plan.periods[0].totalCents).toBe(70000);
    expect(writes()).toHaveLength(0);
  });

  it("refuses what the write refuses", async () => {
    state.who = PERSONAS.owner;
    await expect(ask()).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.admin;
    await expect(ask({ funds: [{ fundId: F.closed, amount: 1 }] })).rejects.toMatchObject({ statusCode: 400 });
    lead();
    await expect(ask()).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("a Reserve line once funds are off (plan-payments-easy Decided 13)", () => {
  const both = [{ fundId: F.op, amount: 320 }, { fundId: F.res, amount: 80 }];
  const collect = () => {
    fundsOn = false;
    state.db.hoa_organizations = state.db.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, modules: { finance_level: "collect" } } : o));
  };

  it("the schedules list says why that line posts nothing, and gives it no next date", async () => {
    await create({ funds: both });
    collect();
    const out = await list(ev({ query: { orgId: ORG } }));
    const byFund = new Map(out.schedules.map((s: any) => [s.fund?.id ?? s.fund, s]));
    expect(byFund.get(F.res)).toMatchObject({ next_due: null, paused_note: expect.stringContaining("Reserve bills are paused. The Collect level doesn't include funds") });
    expect((byFund.get(F.op) as any).paused_note).toBeUndefined();
    expect((byFund.get(F.op) as any).next_due).toBe("2027-01-01");
  });

  it("previews a change to the group without it, and still refuses a new one", async () => {
    await create({ funds: both });
    collect();
    const out = await preview(ev({ body: { orgId: ORG, group: { ...GROUP, funds: both }, scheduleId: rows()[0]!.id } }));
    expect(out.plan.paused).toEqual([F.res]);
    expect(out.plan.periods[0].byFund).toEqual([{ fundId: F.op, cents: 64000 }]);
    await expect(preview(ev({ body: { orgId: ORG, group: { ...GROUP, funds: both } } }))).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("PATCH /api/org/money/schedules/[id]", () => {
  const two = () => create({ funds: [{ fundId: F.op, amount: 320 }, { fundId: F.res, amount: 80 }] });

  it("pauses the whole group by default, or one schedule when asked", async () => {
    await two();
    const [first, second] = rows();
    await change(first!.id, { status: "paused" });
    expect(rows().map((r) => r.status)).toEqual(["paused", "paused"]);
    await change(second!.id, { status: "active", wholeGroup: false });
    expect(rows().map((r) => r.status)).toEqual(["paused", "active"]);
  });

  it("changes one schedule's amount, and nothing of a cancelled one comes back", async () => {
    await two();
    const [first] = rows();
    await change(first!.id, { amount: 350 });
    expect(rows().map((r) => r.amount)).toEqual([350, 80]);
    await change(first!.id, { status: "canceled" });
    await expect(change(first!.id, { status: "active" })).rejects.toMatchObject({ statusCode: 409 });
  });

  it("takes every sibling's share for unit_rate and no amount", async () => {
    await create({ split_method: "unit_rate", funds: [{ fundId: F.op, bps: 8000 }, { fundId: F.res, bps: 2000 }] });
    const [a, b] = rows();
    await expect(change(a!.id, { amount: 5 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(change(a!.id, { fund_share_bps: [{ id: a!.id, bps: 10000 }] })).rejects.toMatchObject({ statusCode: 400 });
    await change(a!.id, { fund_share_bps: [{ id: a!.id, bps: 7500 }, { id: b!.id, bps: 2500 }] });
    expect(rows().map((r) => r.fund_share_bps)).toEqual([7500, 2500]);
  });

  it("refuses another community's schedule, a resident and a QuickBooks lead", async () => {
    await create();
    const id = rows()[0]!.id;
    rows().push({ id: uuid(999), organization: OTHER, status: "active" });
    await expect(change(uuid(999), { status: "paused" })).rejects.toMatchObject({ statusCode: 404 });
    state.who = PERSONAS.owner;
    await expect(change(id, { status: "paused" })).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.admin;
    lead();
    await expect(change(id, { status: "paused" })).rejects.toMatchObject({ statusCode: 409 });
    expect(rows()[0]!.status).toBe("active");
  });
});
