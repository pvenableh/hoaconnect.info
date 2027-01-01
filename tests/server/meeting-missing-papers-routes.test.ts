/**
 * PUT /api/org/meetings/:id/papers-unavailable and PATCH …/attachments/:fileId:
 * who may, that each writes its one field, and another community's 404.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ev, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { M, ORG, WHO, areaGate, presentationsDb } from "./__fixtures__/presentations-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const FILE = uuid(3950);
const state: { who: Who; db: Db } = { who: WHO.admin, db: presentationsDb() };
let put: (e: any) => Promise<any>;
let patch: (e: any) => Promise<any>;
const mark = (body: object, id: string = M.started) => put(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const label = (kind: unknown, id: string = M.started, fileId = FILE) => patch(ev({ params: { id, fileId }, body: { orgId: ORG, kind } }));
const meeting = (id: string = M.started): any => state.db.hoa_meetings!.find((m) => m.id === id);

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireAreaWork", areaGate(state));
  put = (await import("#core/server/api/org/meetings/[id]/papers-unavailable.put")).default as any;
  patch = (await import("#core/server/api/org/meetings/[id]/attachments/[fileId].patch")).default as any;
});
beforeEach(() => {
  state.db = presentationsDb();
  state.db.hoa_meetings_files = [
    { id: "link-1", hoa_meetings_id: M.started, directus_files_id: FILE, kind: null },
    { id: "link-2", hoa_meetings_id: M.theirs, directus_files_id: FILE, kind: null },
  ];
  state.who = WHO.admin;
});

describe("papers-unavailable", () => {
  it("sets and takes back one paper, touching nothing else", async () => {
    const before = { ...meeting() };
    for (const who of [WHO.admin, WHO.manager, WHO.helper]) {
      state.who = who;
      await expect(mark({ paper: "minutes", unavailable: true })).resolves.toEqual({ paper: "minutes", unavailable: true });
      expect(meeting()).toEqual({ ...before, minutes_unavailable: true });
      await mark({ paper: "minutes", unavailable: false });
      expect(meeting().minutes_unavailable).toBe(false);
    }
  });
  it("refuses others, another community's meeting and a bad body", async () => {
    for (const who of [WHO.member, WHO.board, WHO.plainManager, WHO.outsider]) {
      state.who = who;
      await expect(mark({ paper: "agenda", unavailable: true })).rejects.toMatchObject({ statusCode: 403 });
    }
    state.who = WHO.admin;
    await expect(mark({ paper: "agenda", unavailable: true }, M.theirs)).rejects.toMatchObject({ statusCode: 404 });
    for (const bad of [{ paper: "title", unavailable: true }, { paper: "agenda" }, { paper: "agenda", unavailable: "yes" }]) await expect(mark(bad)).rejects.toMatchObject({ statusCode: 400 });
    expect(meeting().agenda_unavailable).toBeUndefined();
  });
});

describe("a file's label", () => {
  const kinds = () => state.db.hoa_meetings_files!.map((l) => l.kind);
  it("is set on this meeting's link only", async () => {
    await expect(label("minutes")).resolves.toEqual({ id: FILE, kind: "minutes" });
    expect(kinds()).toEqual(["minutes", null]);
  });
  it("refuses others, an unknown label, another community's meeting and a file it lacks", async () => {
    state.who = WHO.member;
    await expect(label("agenda")).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.admin;
    await expect(label("recipe")).rejects.toMatchObject({ statusCode: 400 });
    await expect(label("agenda", M.theirs)).rejects.toMatchObject({ statusCode: 404 });
    await expect(label("agenda", M.started, uuid(3951))).rejects.toMatchObject({ statusCode: 404 });
    expect(kinds()).toEqual([null, null]);
  });
});
