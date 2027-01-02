/**
 * A board seat opens the hidden project they made with the paper wizard, and
 * nobody else's (readsOwnProject, project-access.ts): the list, the project
 * and its steps, against the in-memory Directus. Made-up data.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { boardTitleToActor } from "#core/shared/permissions";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: () => [] };
});

const MINE = uuid(8301);
const THEIRS = uuid(8302);
const SHOWN = uuid(8303);
const MAKER = PERSONAS.board;
const OTHER_SEAT: Who = { userId: uuid(5), memberId: uuid(15), office: "secretary" };

const project = (id: string, over: object) => ({
  id, organization: ORG, title: id, status: "planning", member_visible: false, budget_amount: "900.00", parent_project: null, team: null, ...over,
});
const db = (): Db => ({
  ...seed(),
  hoa_projects: [project(MINE, { user_created: MAKER.userId }), project(THEIRS, { user_created: uuid(3) }), project(SHOWN, { user_created: uuid(3), member_visible: true })],
  hoa_project_events: [{ id: "s1", project: MINE, organization: ORG, title: "Deposit", cost_amount: "300.00" }],
  hoa_team_members: [], hoa_member_restrictions: [], hoa_area_grants: [], payment_expenses: [], board_approvals: [], hoa_ideas: [],
});

const state: { who: Who; db: Db } = { who: MAKER, db: db() };
let list: any, one: any, steps: any;

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: state.who.userId }));
  vi.stubGlobal("requireMembership", async () => {
    if (!state.who.memberId) throw Object.assign(new Error("no"), { statusCode: 403 });
  });
  vi.stubGlobal("getBoardSeatActor", async () => boardTitleToActor(state.who.office ?? null));
  for (const [k, v] of Object.entries(await import("#core/server/utils/project-access"))) vi.stubGlobal(k, v);
  list = (await import("#core/server/api/org/projects/index.get")).default;
  one = (await import("#core/server/api/org/projects/[id].get")).default;
  steps = (await import("#core/server/api/org/projects/[id]/events.get")).default;
});
beforeEach(() => {
  state.db = db();
});

const at = (who: Who, id = MINE) => {
  state.who = who;
  return ev({ query: { orgId: ORG }, params: { id } });
};
const listed = async (who: Who) => ((await list(at(who))) as any[]).map((p) => p.id);

describe("the maker of a hidden project", () => {
  it("has it in the list and opens it, without its money", async () => {
    expect(await listed(MAKER)).toEqual([MINE, SHOWN]);
    const rows = (await list(at(MAKER))) as any[];
    for (const r of [rows[0], await one(at(MAKER))]) {
      expect(r.id).toBe(MINE);
      expect(r).not.toHaveProperty("budget_amount");
      expect(r).not.toHaveProperty("user_created");
    }
    const [step] = await steps(at(MAKER));
    expect(step).toMatchObject({ title: "Deposit" });
    expect(step).not.toHaveProperty("cost_amount");
  });

  it("opens no one else's hidden project", async () => {
    await expect(one(at(MAKER, THEIRS))).rejects.toMatchObject({ statusCode: 403 });
    await expect(steps(at(MAKER, THEIRS))).rejects.toMatchObject({ statusCode: 403 });
  });

  it.each([
    ["another board seat", OTHER_SEAT],
    ["a plain member", PERSONAS.owner],
    ["the maker once their board seat has ended", { ...MAKER, office: null } as Who],
  ])("is not opened to %s", async (_name, who) => {
    expect(await listed(who)).toEqual([SHOWN]);
    await expect(one(at(who))).rejects.toMatchObject({ statusCode: 403 });
    await expect(steps(at(who))).rejects.toMatchObject({ statusCode: 403 });
  });
});
