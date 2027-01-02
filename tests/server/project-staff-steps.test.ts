/**
 * Payment and "last day to give notice" steps are the project's own people's:
 * a resident is sent none of them by the project, its steps, the list, the
 * timeline or a task, and every board seat still reads them. Against the in-memory Directus. Made-up data.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { boardTitleToActor } from "#core/shared/permissions";

const live = { on: true, batch: true };
vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (_c: string, f: string[]) => (live.on ? f.filter((x) => ["kind_hint", "remind", "remind_to"].includes(x)) : []) };
});
vi.mock("#core/server/utils/access-snapshot", async (orig) => {
  const m = await orig<any>();
  return { ...m, batchWithAccessSnapshot: async (...a: any[]) => {
    if (!live.batch) throw new Error("down");
    return (globalThis as any).batchWithAccessSnapshot(...a);
  } };
});

const P = uuid(8501);
const MAKER = PERSONAS.board;
const STAFF_ONLY = ["Deposit due", "Last day to give notice"];
const steps = () => [
  { id: "s1", title: "Deposit due", kind_hint: "payment", remind: true, remind_to: null, cost_amount: "300.00" },
  { id: "s2", title: "Last day to give notice", kind_hint: "notice" },
  { id: "s3", title: "Work starts", kind_hint: "start", depends_on: { id: "s1", title: "Deposit due", kind_hint: "payment" } },
  { id: "s4", title: "Older payment", type: "payment", kind_hint: null },
].map((s) => ({ organization: ORG, project: P, event_date: "2027-03-01", ...s }));
const db = (): Db => ({
  ...seed(),
  hoa_projects: [{ id: P, organization: ORG, title: "Roof", status: "active", member_visible: true, user_created: MAKER.userId, parent_project: null, team: null, events: steps(), parent_event: { id: "s2", title: "Last day to give notice", kind_hint: "notice", project: { id: P, member_visible: true } } }],
  hoa_project_events: steps(),
  hoa_tasks: [{ id: "t1", organization: ORG, title: "Call them", project: { id: P, title: "Roof", member_visible: true }, project_event: steps()[1] }],
  hoa_team_members: [], hoa_member_restrictions: [], hoa_area_grants: [], payment_expenses: [], board_approvals: [], hoa_ideas: [], project_payments: [], vendor_records: [],
});

const state: { who: Who; db: Db } = { who: MAKER, db: db() };
const routes: Record<string, any> = {};

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: state.who.userId }));
  vi.stubGlobal("requireMembership", async () => {});
  vi.stubGlobal("getBoardSeatActor", async () => boardTitleToActor(state.who.office ?? null));
  for (const [k, v] of Object.entries(await import("#core/server/utils/project-access"))) vi.stubGlobal(k, v);
  routes.project = (await import("#core/server/api/org/projects/[id].get")).default;
  routes.steps = (await import("#core/server/api/org/projects/[id]/events.get")).default;
  routes.list = (await import("#core/server/api/org/projects/index.get")).default;
  routes.timeline = (await import("#core/server/api/org/projects-timeline.get")).default;
  routes.tasks = (await import("#core/server/api/org/tasks/index.get")).default;
});
beforeEach(() => {
  live.on = live.batch = true;
  state.db = db();
});

const get = (route: string, who: Who) => {
  state.who = who;
  return routes[route](ev({ query: { orgId: ORG, ...(route === "tasks" ? { project: P } : {}) }, params: { id: P } }));
};

describe.each([["in one request", true], ["when that request fails", false]])("a resident reading %s", (_n, batch) => {
  beforeEach(() => void (live.batch = batch));
  it.each(["project", "steps", "list", "timeline", "tasks"])("is sent nothing of them by the %s read", async (route) => {
    const sent = JSON.stringify(await get(route, PERSONAS.owner));
    expect(sent.length).toBeGreaterThan(20);
    for (const title of STAFF_ONLY) expect(sent).not.toContain(title);
    expect(sent).not.toMatch(/"kind_hint":"(payment|notice)"|remind|user_created/);
    if (route === "project" || route === "steps") expect(sent).toContain("Older payment");
  });
});

describe("the project's own people", () => {
  const OTHER_SEAT: Who = { userId: uuid(5), memberId: uuid(15), office: "secretary" };
  it.each(["project", "steps", "list", "timeline", "tasks"])("every board seat is told of them by the %s read", async (route) => {
    for (const who of [MAKER, OTHER_SEAT]) {
      const sent = JSON.stringify(await get(route, who));
      // The task is on the notice step alone.
      for (const title of route === "tasks" ? STAFF_ONLY.slice(1) : STAFF_ONLY) expect(sent).toContain(title);
      expect(sent).not.toContain("user_created");
      // What a step costs stays with whoever works projects.
      if (route === "project" || route === "steps") expect(sent).not.toContain("cost_amount");
    }
  });
  it("an admin reads every step, with its reminder", async () => {
    const rows = (await get("steps", PERSONAS.admin)) as any[];
    expect(rows.map((r) => r.title)).toEqual(expect.arrayContaining(STAFF_ONLY));
    expect(rows.find((r) => r.id === "s1")).toMatchObject({ remind: true });
  });
});
