/**
 * POST /api/org/projects/:id/updates: who may ask, what is stored, nothing for
 * a hidden project or before the field is applied. Made-up data.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

const live = { on: true };
vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (_c: string, fields: string[]) => (live.on ? [...fields] : []) };
});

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

afterEach(() => void vi.useRealTimers());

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

  it("counts days on the community's clock, not UTC's", async () => {
    // 8 pm on March 2 in Florida is already March 3 in UTC.
    vi.useFakeTimers({ now: new Date("2027-03-03T01:00:00Z"), toFake: ["Date"] });
    state.db.hoa_organizations!.find((o: any) => o.id === ORG)!.timezone = "America/New_York";
    Object.assign(state.db.hoa_projects![0]!, { date_created: "2027-03-02", start_date: "2027-03-03" });
    expect((await call({ made: true })).moment.html).toContain("Work is planned to start on March 3, 2027.");
  });

  it("does not call a project residents have known for months a new one", async () => {
    Object.assign(state.db.hoa_projects![0]!, { date_created: "2026-01-05" });
    const { moment } = await call({ made: true });
    expect(moment).toMatchObject({ key: "made", subject: "Update: Roof" });
    expect(moment.html).toContain("Here is an update on our project: Roof.");
    expect(moment.html).not.toContain("new project");
  });

  it("refuses whoever may not send a notice", async () => {
    state.who = PERSONAS.owner;
    await expect(call()).rejects.toMatchObject({ statusCode: 403 });
  });
});
