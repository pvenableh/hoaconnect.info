/** Who a project date is told to, and what the board's home lists. Made-up data. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { stubMoney } from "./__fixtures__/money-env";
import { matches } from "./support/memory-directus";
import { directusReminderStore } from "#core/server/utils/reminders";
import { resolveReminderSettings } from "#core/shared/reminders/settings";
import { fromProjectDates } from "#core/shared/home/need-sources";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  // The nested project filter, read over rows that already carry their relations.
  const readItemsBatch = async (specs: Record<string, any>) =>
    Object.fromEntries(Object.entries(specs).map(([k, q]) => [k, ((state.db as any)[q.collection] ?? []).filter((r: any) => matches(r, q.filter))]));
  return { ...m, readItemsBatch, liveFieldsOf: (_c: string, f: readonly string[]) => (state.ready ? [...f] : []) };
});

const P = uuid(8201);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const roof = () => ({ id: P, organization: ORG, title: "Roof", status: "active" });
const step = (id: string, days: number, over: Record<string, unknown> = {}) => ({
  id,
  organization: ORG,
  title: id,
  status: "scheduled",
  event_date: inDays(days),
  remind: true,
  project: roof(),
  ...over,
});
const paper = { id: "k1", kind: "contract", outcome: "accepted", ends_on: inDays(100), renewal: "renews", renews_months: 12, notice_by_days: 90, notice_from_days: 120, handled_term: null, handled_as: null, vendor: { status: "active" } };
const db = (): Db => ({
  ...seed(),
  hoa_project_events: [
    step("soon", 3),
    step("late", -20),
    step("far", 40),
    step("done", -2, { status: "completed" }),
    step("quiet", 2, { remind: false }),
    step("held", 2, { project: { ...roof(), status: "on_hold" } }),
    step("notice", 10, { kind_hint: "notice", record: paper }),
  ],
});
const state: { who: Who; db: Db; ready: boolean } = { who: PERSONAS.admin, db: db(), ready: true };
let dates: typeof import("#core/server/utils/project-dates");

beforeAll(async () => {
  stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("requireModule", async () => undefined);
  dates = await import("#core/server/utils/project-dates");
});
beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  state.ready = true;
});

describe("who is told", () => {
  const ROLE = "role-admin";
  const seat = { board_member_terms: [{ title: "treasurer", status: "published", term_start: "2020-01-01", term_end: null }] };
  const members = ["admin", "chosen", "assignee", "helper", "worker"].map((user) => ({ organization: ORG, status: "active", user, role: user === "admin" ? ROLE : null, ...(user === "helper" ? seat : {}) }));
  const told = async (over: Record<string, unknown>, modules: unknown = {}, shown = true) => {
    vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: ROLE } }));
    const project = { ...roof(), member_visible: shown, user_created: "helper", assigned_to: [{ directus_users_id: "helper" }, { directus_users_id: "worker" }, { directus_users_id: "left" }] };
    const tables: Record<string, any[]> = {
      hoa_project_events: [step("s", 1, { project, ...over })],
      hoa_organizations: [{ id: ORG, modules, feature_locks: null }],
      hoa_members: [...members, { organization: ORG, status: "inactive", user: "left", role: ROLE }],
      hoa_team_members: [], hoa_member_restrictions: [], hoa_area_grants: [],
    };
    const read = async (c: string, q: any) => tables[c]!.filter((r) => matches(r, q.filter)) as any[];
    return (await dates.readProjectSteps(read, ORG, new Date(), inDays(8)))[0]?.userIds;
  };

  it("the chosen person, else the assignee, else the project's people; admins always, nobody who left", async () => {
    expect(await told({ remind_to: "chosen", assigned_to: "assignee" })).toEqual(["chosen", "admin"]);
    expect(await told({ remind_to: "left", assigned_to: "assignee" })).toEqual(["assignee", "admin"]);
    expect(await told({ assigned_to: null })).toEqual(["helper", "worker", "admin"]);
    expect(await told({}, { projects: false })).toBeUndefined();
    expect(await told({ remind: false })).toBeUndefined();
  });
  it("skips someone chosen who can no longer open the step", async () => {
    const payment = { kind_hint: "payment", assigned_to: "assignee" };
    expect(await told({ ...payment, remind_to: "chosen" })).toEqual(["assignee", "admin"]);
    expect(await told({ ...payment, remind_to: "helper" })).toEqual(["helper", "admin"]);
    expect(await told({ remind_to: "chosen", assigned_to: "assignee" }, {}, false)).toEqual(["assignee", "admin"]);
    expect(await told({ remind_to: "helper", assigned_to: "assignee" }, {}, false)).toEqual(["helper", "admin"]);
  });
});

describe("the reminder run", () => {
  it("does not read project steps before the fields are applied", async () => {
    const seen: string[] = [];
    const directus = { request: async (o: any) => (seen.push(o.collection), []) };
    const load = (ready: boolean) =>
      directusReminderStore(directus, { projectDatesReady: () => ready, contractsReady: () => false }).loadSnapshot(
        { id: ORG, slug: "oak", name: "Oak", timeZone: "America/New_York", graceDays: 0, reminders: null },
        resolveReminderSettings({ rules: { project: { enabled: true } } }),
        { asOf: new Date(), rules: ["project"] }
      );
    await load(false);
    expect(seen).toEqual([]);
    await load(true);
    expect(seen).toEqual(["hoa_project_events"]);
  });
});

describe("the board's home", () => {
  const ids = async () => (await dates.projectDatesDue(ev({}), ORG)).dates.map((d) => `${d.id}${d.late ? ":late" : ""}`);

  it("lists the next 14 days and the late ones, leaving a notice date to the contract card", async () => {
    // Notice by 90 days before a term ending in 100: day 10, and the card is showing it.
    expect(await ids()).toEqual(["late:late", "soon"]);
    state.db.hoa_organizations![0]!.modules = { vendors: false };
    expect(await ids()).toEqual(["late:late", "soon", "notice"]);
  });

  it("leaves out a notice date the board has already decided about", async () => {
    const decided = { ...paper, handled_term: paper.ends_on, handled_as: "kept" };
    state.db.hoa_project_events = [step("notice", 10, { kind_hint: "notice", record: decided })];
    expect(await ids()).toEqual([]);
  });

  it("is for admins and board seats, and empty before the fields are applied", async () => {
    state.who = { ...PERSONAS.board, office: "treasurer" } as Who;
    expect(await ids()).toHaveLength(2);
    state.who = PERSONAS.owner;
    await expect(ids()).rejects.toMatchObject({ statusCode: 403 });
    state.who = PERSONAS.admin;
    state.ready = false;
    expect(await ids()).toEqual([]);
  });

  it("cards say what the date is and open the project", () => {
    const row = { id: "s", projectId: "p", project: "Roof", title: "Deposit", kind: "payment", date: "2026-11-20", late: false };
    const [pay, late] = fromProjectDates([row, { ...row, date: "2026-11-10", late: true }], "board", new Date("2026-11-17T12:00:00Z"));
    expect(pay).toMatchObject({ source: "project-date", tier: 1, title: "Roof: Deposit", route: "/projects/p", eyebrow: "Pay by Friday" });
    expect(late).toMatchObject({ tier: 1, eyebrow: "Overdue 7 days", detail: "Not marked done" });
  });
});
