/**
 * GET /api/org/setup/payments-launch and POST …/mark (package 5.4,
 * docs/spec-payments-onboarding.md §5.3, §5.4): the marks write, undo and log
 * one board-only ledger line each; "No Old Balances" is refused while a batch
 * waits for the board; marking invites and sends nothing.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
const ledger: any[] = [];
vi.mock("#core/server/utils/audit-log", () => ({ writeAuditEntry: async (e: any) => (ledger.push(e), `l-${ledger.length}`) }));

const WHO = {
  admin: PERSONAS.admin,
  treasurer: PERSONAS.board,
  secretary: { userId: uuid(302), memberId: uuid(312), office: "secretary" } as Who,
  owner: PERSONAS.owner,
};

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, modules: { payments: true }, books_start_date: "2027-01-01", timezone: "America/New_York", is_demo: false, payments_launch: null } : o,
    ),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: uuid(312), organization: ORG, user: uuid(302), first_name: "Sam", last_name: "Lee", status: "active" },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(322), hoa_member: uuid(312), title: "secretary", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    hoa_units: [], hoa_member_units: [], finance_funds: [], payment_schedules: [], opening_adjustments: [], launch_kits: [], payment_transactions: [], hoa_invitations: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
let get: (e: any) => Promise<any>;
let mark: (e: any) => Promise<any>;

const as = (who: Who) => (state.who = who);
const read = () => get(ev({ query: { orgId: ORG } }));
const post = (body: Record<string, unknown>) => mark(ev({ body: { orgId: ORG, ...body } }));
const refused = (p: Promise<any>) => p.then(() => ({ status: 200, reason: null }), (e) => ({ status: e.statusCode, reason: e.data?.reason ?? null }));
const stored = () => state.db.hoa_organizations!.find((o) => o.id === ORG)!.payments_launch;
const stepOf = (p: any, key: string) => p.steps.find((s: any) => s.key === key);
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  get = (await import("#core/server/api/org/setup/payments-launch/index.get")).default as any;
  mark = (await import("#core/server/api/org/setup/payments-launch/mark.post")).default as any;
});

beforeEach(() => {
  state.db = db();
  as(WHO.admin);
  fake.reset();
  ledger.length = 0;
  cap.notices.length = 0;
});

describe("GET payments-launch", () => {
  it("is for admins and the board, and writes nothing", async () => {
    as(WHO.owner);
    expect((await refused(read())).status).toBe(403);
    as(WHO.secretary);
    const p = await read();
    expect(p.steps).toHaveLength(13);
    expect(stepOf(p, "letter_sent")).toMatchObject({ done: false, canMark: false, canUndo: false });
    expect(writes()).toHaveLength(0);
  });
});

describe("POST payments-launch/mark", () => {
  it.each(["letter_sent", "owners_invited"])("%s: the Treasurer marks it, it is logged, and undone", async (step) => {
    as(WHO.treasurer);
    const p = await post({ step, done: true, at: "2026-12-10", note: "Mailed 34 letters" });
    expect(stepOf(p, step)).toMatchObject({ done: true, by: "Ann Lee", at: "2026-12-10", note: "Mailed 34 letters", canUndo: true });
    expect(stored()).toEqual({ [step]: { at: "2026-12-10", by: ID.userAnn, note: "Mailed 34 letters" } });
    expect(ledger).toEqual([expect.objectContaining({ event_type: "launch_step_marked", visibility: "board", actor_user: ID.userAnn })]);

    const back = await post({ step, done: false });
    expect(stepOf(back, step).done).toBe(false);
    expect(stored()).toEqual({});
    expect(ledger.map((e) => e.event_type)).toEqual(["launch_step_marked", "launch_step_unmarked"]);
    // Nothing was invited or sent: the only write is the community's marks.
    expect(state.db.hoa_invitations).toEqual([]);
    expect(cap.notices).toEqual([]);
    expect([...new Set(writes().map((c) => c.collection))]).toEqual(["hoa_organizations"]);
  });

  it("a second mark keeps the first and logs nothing", async () => {
    await post({ step: "letter_sent", done: true, at: "2026-12-10" });
    fake.reset();
    await post({ step: "letter_sent", done: true, at: "2026-12-11" });
    expect(stored().letter_sent.at).toBe("2026-12-10");
    expect(writes()).toHaveLength(0);
    expect(ledger).toHaveLength(1);
  });

  it("only an admin or the person who marked it can undo; the Secretary can't mark", async () => {
    as(WHO.secretary);
    expect((await refused(post({ step: "letter_sent", done: true }))).status).toBe(403);
    as(WHO.admin);
    await post({ step: "letter_sent", done: true });
    as(WHO.treasurer);
    expect((await refused(post({ step: "letter_sent", done: false }))).status).toBe(403);
    as(WHO.admin);
    await post({ step: "letter_sent", done: false });
    expect(stored()).toEqual({});
  });

  it("refuses a date that hasn't happened, and the demo", async () => {
    expect(await refused(post({ step: "letter_sent", done: true, at: "2999-01-01" }))).toEqual({ status: 422, reason: "future" });
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.is_demo = true;
    expect((await refused(post({ step: "letter_sent", done: true }))).status).toBe(403);
    expect(writes()).toHaveLength(0);
  });

  it("No Old Balances is refused while a batch waits for the board", async () => {
    state.db.opening_adjustments = [{ id: uuid(851), organization: ORG, kind: "owner", status: "proposed", amount: "533.33", fees_amount: "0.00" }];
    expect(await refused(post({ step: "no_old_balances", done: true }))).toEqual({ status: 409, reason: "batch_waiting" });
    expect(stored()).toBeNull();

    state.db.opening_adjustments = [];
    const p = await post({ step: "no_old_balances", done: true });
    expect(stepOf(p, "balances").done).toBe(true);
    expect(stored().no_old_balances.by).toBe(ID.userAdmin);
    expect(ledger.at(-1).summary).toContain('marked "No Old Balances"');
  });
});
