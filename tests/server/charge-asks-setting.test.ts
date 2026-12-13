/**
 * "Managers may ask to Move or Waive", per community (plan-payments-easy
 * Decided 13, amended): the setting's route, and what it opens.
 *
 *   PATCH /api/org/money/charge-asks            an admin or a board seat
 *   POST  /api/org/money/charges/[id]/waive     a manager with Projects only when on
 *   POST  /api/org/money/charges/[id]/move      the same
 *   POST  /api/org/money/approvals/[id]/decide  never the manager
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { MANAGER_CHARGE_ASKS_KEY } from "#core/shared/money/charge-asks";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const U = { pat: uuid(301), dee: uuid(303) };
const M = { pat: uuid(311), dee: uuid(313) };
const CHARGE = uuid(801);
const WHO = {
  admin: PERSONAS.admin,
  pat: { userId: U.pat, memberId: M.pat, office: "president" } as Who,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  dee: { userId: U.dee, memberId: M.dee, office: "director" } as Who,
  bob: PERSONAS.owner,
  max: PERSONAS.manager,
  // A property manager granted something other than Projects.
  plain: { ...PERSONAS.manager, grants: { directory: true } } as Who,
  nobody: PERSONAS.nobody,
};

function db(modules: Record<string, unknown> = {}): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, modules } : o)),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: M.pat, organization: ORG, user: U.pat, first_name: "Pat", last_name: "Park", status: "active" },
      { id: M.dee, organization: ORG, user: U.dee, first_name: "Dee", last_name: "Diaz", status: "active" },
      { id: PERSONAS.manager.memberId, organization: ORG, user: PERSONAS.manager.userId, first_name: "Max", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: { projects: true } },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(321), hoa_member: M.pat, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
      { id: uuid(323), hoa_member: M.dee, title: "director", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    payment_requests: [
      { id: CHARGE, organization: ORG, member: ID.memberBob, title: "March dues", request_type: "monthly_dues", status: "overdue", amount: 300, amount_paid: 0, amount_remaining: 300, waiver: null },
    ],
    payment_expenses: [],
    money_approvals: [],
    money_approval_decisions: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const ROUTES = {
  setting: "#core/server/api/org/money/charge-asks.patch",
  waive: "#core/server/api/org/money/charges/[id]/waive.post",
  move: "#core/server/api/org/money/charges/[id]/move.post",
  decide: "#core/server/api/org/money/approvals/[id]/decide.post",
  charges: "#core/server/api/org/money/charges.get",
};

const as = (who: Who) => (state.who = who);
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));
const modulesNow = () => state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules as Record<string, unknown>;
const set = (on: boolean) => h.setting!(ev({ body: { orgId: ORG, managers_may_ask: on } }));
const waive = () => h.waive!(ev({ params: { id: CHARGE }, body: { orgId: ORG, reason: "Storm damage" } }));
const move = () => h.move!(ev({ params: { id: CHARGE }, body: { orgId: ORG, member: M.dee, reason: "Wrong household" } }));
const decide = (id: string) => h.decide!(ev({ params: { id }, body: { orgId: ORG, decision: "approve" } }));

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async () => undefined);
  for (const [k, path] of Object.entries(ROUTES)) h[k] = (await import(/* @vite-ignore */ path)).default;
});

beforeEach(() => {
  state.db = db();
  as(WHO.admin);
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
});

describe("the setting", () => {
  it("an admin or a board seat turns it on and off, keeping the other keys, with an audit line", async () => {
    for (const who of [WHO.admin, WHO.dee]) {
      state.db = db({ finance_level: "track" });
      cap.ledger.length = 0;
      as(who);
      await expect(set(true)).resolves.toMatchObject({ managers_may_ask: true, changed: true });
      expect(modulesNow()).toEqual({ finance_level: "track", [MANAGER_CHARGE_ASKS_KEY]: true });
      await expect(set(false)).resolves.toMatchObject({ changed: true });
      expect(modulesNow()).toEqual({ finance_level: "track", [MANAGER_CHARGE_ASKS_KEY]: false });
      expect(cap.ledger).toHaveLength(2);
    }
  });

  it("choosing what is already set writes nothing", async () => {
    await expect(set(false)).resolves.toMatchObject({ changed: false });
    expect(writes()).toHaveLength(0);
    expect(cap.ledger).toHaveLength(0);
  });

  it("403 for a manager (Projects or not) and an owner, whether off or on; 401 signed out", async () => {
    for (const modules of [{}, { [MANAGER_CHARGE_ASKS_KEY]: true }]) {
      state.db = db(modules);
      for (const who of [WHO.max, WHO.plain, WHO.bob]) {
        as(who);
        await expect(set(true)).rejects.toMatchObject({ statusCode: 403 });
      }
    }
    as(WHO.nobody);
    await expect(set(true)).rejects.toMatchObject({ statusCode: 401 });
    expect(writes()).toHaveLength(0);
  });

  it("400 for anything but the one switch", async () => {
    await expect(h.setting!(ev({ body: { orgId: ORG, managers_may_ask: "yes" } }))).rejects.toMatchObject({ statusCode: 400 });
    await expect(h.setting!(ev({ body: { orgId: ORG, managers_may_ask: true, modules: {} } }))).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("off (the default)", () => {
  it.each([undefined, false, "true"])("%s: a manager's ask is 403 and opens nothing", async (stored) => {
    state.db = db(stored === undefined ? {} : { [MANAGER_CHARGE_ASKS_KEY]: stored });
    as(WHO.max);
    for (const ask of [waive, move]) {
      await expect(ask()).rejects.toMatchObject({ statusCode: 403, message: "Only the board or an admin can ask for this." });
    }
    expect(state.db.money_approvals).toHaveLength(0);
    expect(writes()).toHaveLength(0);
  });

  it("the Charges read, where Move and Waive show, is not a manager's", async () => {
    as(WHO.max);
    await expect(h.charges!(ev({ query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("on", () => {
  beforeEach(() => {
    state.db = db({ [MANAGER_CHARGE_ASKS_KEY]: true });
  });

  it.each([
    ["waive", waive],
    ["move", move],
  ])("%s: the manager's ask opens an approval the manager cannot decide; a board seat can", async (kind, ask) => {
    as(WHO.max);
    const res = await ask();
    expect(state.db.money_approvals).toHaveLength(1);
    expect(state.db.money_approvals![0]).toMatchObject({ kind, requested_by: PERSONAS.manager.userId });
    await expect(decide(res.approval.id)).rejects.toMatchObject({ statusCode: 403 });
    expect(state.db.money_approval_decisions).toHaveLength(0);
    as(WHO.pat);
    await decide(res.approval.id);
    as(WHO.ann);
    await decide(res.approval.id);
    expect(state.db.money_approvals![0]!.state).toBe("approved");
  });

  it("a manager without the projects grant and an owner are still refused", async () => {
    for (const who of [WHO.plain, WHO.bob]) {
      as(who);
      await expect(waive()).rejects.toMatchObject({ statusCode: 403 });
      await expect(move()).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(state.db.money_approvals).toHaveLength(0);
  });

  it("asking is all it gives: the books stay closed to the manager", async () => {
    as(WHO.max);
    await expect(h.charges!(ev({ query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
  });
});
