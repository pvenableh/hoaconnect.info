/**
 * POST /api/org/projects/:id/updates: who may ask, what is stored, nothing for
 * a hidden project or before the field is applied. Made-up data.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

const live = { on: true };
vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => ({
  ...(await orig<any>()),
  liveFieldsOf: (_c: string, fields: string[]) => (live.on ? [...fields] : []),
}));

const SHOWN = uuid(8401);
const HIDDEN = uuid(8402);
const today = new Date().toISOString().slice(0, 10);
const project = (id: string, over: object) => ({
  id, organization: ORG, title: "Roof", status: "active", member_visible: true, date_created: today, start_date: null, due_date: null, completion_date: null, ...over,
});
const db = (): Db => ({
  ...seed(),
  hoa_projects: [project(SHOWN, {}), project(HIDDEN, { member_visible: false })],
  hoa_project_events: [],
});

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let handler: any;

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("requireAreaWork", async () => {
    if (state.who !== PERSONAS.admin) throw Object.assign(new Error("no"), { statusCode: 403 });
  });
  vi.stubGlobal("requireModule", async () => {});
  handler = (await import("#core/server/api/org/projects/[id]/updates.post")).default;
});
beforeEach(() => {
  live.on = true;
  state.who = PERSONAS.admin;
  state.db = db();
});

const call = (body: object = {}, id = SHOWN) => handler(ev({ body: { orgId: ORG, ...body }, params: { id } }));
const stored = (id = SHOWN) => state.db.hoa_projects!.find((p: any) => p.id === id)!.update_asked as any;

describe("the project's quiet line", () => {
  it("asks, stores the answer, and does not ask again", async () => {
    expect((await call()).moment.key).toBe("made");
    expect(await call({ answer: "made" })).toEqual({ moment: null });
    expect(stored().seen).toContain("made");
    expect(await call()).toEqual({ moment: null });
    // The wizard's button still drafts it: a press is its own asking.
    expect((await call({ made: true })).moment.key).toBe("made");
  });

  it("says and stores nothing for a hidden project", async () => {
    expect(await call({}, HIDDEN)).toEqual({ moment: null });
    expect(await call({ made: true }, HIDDEN)).toEqual({ moment: null });
    expect(stored(HIDDEN)).toBeUndefined();
  });

  it("asks nothing and writes nothing until the field is applied", async () => {
    live.on = false;
    expect(await call()).toEqual({ moment: null });
    expect(await call({ answer: "made" })).toEqual({ moment: null });
    expect(stored()).toBeUndefined();
  });

  it("refuses whoever may not send a notice", async () => {
    state.who = PERSONAS.owner;
    await expect(call()).rejects.toMatchObject({ statusCode: 403 });
  });
});
