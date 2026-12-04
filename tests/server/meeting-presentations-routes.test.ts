/**
 * A meeting's decks (docs/spec-meeting-presentations.md, "Routes"): the work
 * route that attaches, orders and detaches them, the work page's meeting read
 * that carries them, and the member read (GET /api/org/meetings/mine
 * ?with=presentations) that lists only the decks each meeting opens to the
 * caller. Run against the in-memory Directus.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ev, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { D, M, ORG, WHO, areaGate, presentationsDb } from "./__fixtures__/presentations-db";
import { MAX_DECKS_PER_MEETING } from "#core/shared/presentations/slides";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: WHO.admin, db: presentationsDb() };

type Call = (o: { query?: any; body?: any; params?: any }) => Promise<any>;
const route = async (path: string): Promise<Call> => {
  const handler = (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<any>;
  return (o) => handler(ev(o));
};

const WORKERS = [WHO.admin, WHO.manager, WHO.helper];
const NOT_WORKERS = [WHO.member, WHO.board, WHO.plainManager, WHO.outsider];

/** The meeting's decks as stored: deck ids in their order. */
const decksOn = (meetingId: string) =>
  (state.db.hoa_meetings_presentations ?? [])
    .filter((l) => l.hoa_meetings_id === meetingId)
    .sort((a, b) => a.sort - b.sort)
    .map((l) => l.hoa_presentations_id);

beforeAll(() => {
  stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireAreaWork", areaGate(state));
});

beforeEach(() => {
  state.db = presentationsDb();
  state.who = WHO.admin;
});

describe("PUT /api/org/meetings/:id/presentations", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/meetings/[id]/presentations.put");
  });
  const put = (meetingId: string, ids: unknown, orgId: string | null = ORG) => call({ params: { id: meetingId }, body: { orgId: orgId ?? undefined, ids } });

  it("refuses without a session, an orgId or the meetings area", async () => {
    state.who = { userId: null } as Who;
    await expect(put(M.upcoming, [D.open])).rejects.toMatchObject({ statusCode: 401 });
    state.who = WHO.admin;
    await expect(put(M.upcoming, [D.open], null)).rejects.toMatchObject({ statusCode: 400 });
    for (const who of NOT_WORKERS) {
      state.who = who;
      await expect(put(M.upcoming, [D.open]), JSON.stringify(who)).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(decksOn(M.upcoming)).toEqual([D.early, D.earlyOn]);
  });

  it("attaches, orders and detaches in one save; a detached deck stays, and so do its other meetings", async () => {
    for (const who of WORKERS) {
      state.db = presentationsDb();
      state.who = who;
      await expect(put(M.upcoming, [D.loose, D.earlyOn, D.open])).resolves.toEqual({ ids: [D.loose, D.earlyOn, D.open] });
      expect(decksOn(M.upcoming)).toEqual([D.loose, D.earlyOn, D.open]);
      expect(state.db.hoa_presentations!.some((d) => d.id === D.early)).toBe(true);
      expect(decksOn(M.undated)).toEqual([D.early]);
      expect(decksOn(M.started)).toEqual([D.open, D.draft]);
    }
  });

  it("reorders without new rows, and writes nothing when nothing changed", async () => {
    const before = state.db.hoa_meetings_presentations!.filter((l) => l.hoa_meetings_id === M.upcoming).map((l) => l.id).sort();
    await put(M.upcoming, [D.earlyOn, D.early]);
    expect(decksOn(M.upcoming)).toEqual([D.earlyOn, D.early]);
    expect(state.db.hoa_meetings_presentations!.filter((l) => l.hoa_meetings_id === M.upcoming).map((l) => l.id).sort()).toEqual(before);
    const snapshot = JSON.stringify(state.db.hoa_meetings_presentations);
    await put(M.upcoming, [D.earlyOn, D.early]);
    expect(JSON.stringify(state.db.hoa_meetings_presentations)).toBe(snapshot);
  });

  it("an empty list detaches every deck", async () => {
    await put(M.started, []);
    expect(decksOn(M.started)).toEqual([]);
    expect(state.db.hoa_presentations!.map((d) => d.id)).toEqual(expect.arrayContaining([D.open, D.draft]));
  });

  it("another community's meeting, or one that does not exist, is a 404", async () => {
    await expect(put(M.theirs, [D.open])).rejects.toMatchObject({ statusCode: 404 });
    await expect(put(uuid(2999), [D.open])).rejects.toMatchObject({ statusCode: 404 });
    expect(decksOn(M.theirs)).toEqual([D.theirs]);
  });

  it("another community's deck, or one that does not exist, is a 404 and writes nothing", async () => {
    const snapshot = JSON.stringify(state.db.hoa_meetings_presentations);
    await expect(put(M.upcoming, [D.open, D.theirs])).rejects.toMatchObject({ statusCode: 404, message: "Presentation not found" });
    await expect(put(M.upcoming, [uuid(2998)])).rejects.toMatchObject({ statusCode: 404 });
    expect(JSON.stringify(state.db.hoa_meetings_presentations)).toBe(snapshot);
  });

  it(`refuses a list that is not one, repeats a deck, names one badly, or holds more than ${MAX_DECKS_PER_MEETING}`, async () => {
    const snapshot = JSON.stringify(state.db.hoa_meetings_presentations);
    for (const ids of [undefined, "x", { 0: D.open }, [D.open, D.open], [D.open, 7], [""], Array.from({ length: MAX_DECKS_PER_MEETING + 1 }, (_, i) => uuid(5000 + i))]) {
      await expect(put(M.upcoming, ids), JSON.stringify(ids)).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(JSON.stringify(state.db.hoa_meetings_presentations)).toBe(snapshot);
  });

  it(`takes exactly ${MAX_DECKS_PER_MEETING} decks`, async () => {
    const extra = Array.from({ length: MAX_DECKS_PER_MEETING }, (_, i) => ({
      id: uuid(6000 + i),
      organization: ORG,
      status: "draft",
      title: `Deck ${i}`,
      show_before_meeting: false,
    }));
    state.db.hoa_presentations!.push(...extra);
    await put(M.upcoming, extra.map((d) => d.id));
    expect(decksOn(M.upcoming)).toHaveLength(MAX_DECKS_PER_MEETING);
  });
});

describe("GET /api/org/meetings (the work page) carries each meeting's decks", () => {
  it("in the same read, in order", async () => {
    const call = await route("#core/server/api/org/meetings/index.get");
    const { meetings } = await call({ query: { orgId: ORG } });
    const started = meetings.find((m: any) => m.id === M.started);
    const decks = [...started.presentations].sort((a: any, b: any) => a.sort - b.sort).map((l: any) => l.hoa_presentations_id);
    expect(decks).toEqual([
      expect.objectContaining({ id: D.open, title: "Budget 2027", status: "published" }),
      expect.objectContaining({ id: D.draft, title: "Roof options", status: "draft" }),
    ]);
  });
});

describe("GET /api/org/meetings/mine?with=presentations", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/meetings/mine.get");
  });
  const mine = async (withDecks = true) => {
    const { meetings } = await call({ query: { orgId: ORG, ...(withDecks ? { with: "presentations" } : {}) } });
    return Object.fromEntries(meetings.map((m: any) => [m.id, m.presentations?.map((d: any) => d.id)]));
  };

  it("a member gets, under each meeting, only the decks that meeting opens to them", async () => {
    for (const who of [WHO.member, WHO.board]) {
      state.who = who;
      expect(await mine()).toEqual({
        // Started: the published deck; the draft is left out.
        [M.started]: [D.open],
        // Not started: only the deck with the switch on.
        [M.upcoming]: [D.earlyOn],
        // No date has not started.
        [M.undated]: [],
      });
    }
  });

  it("each deck carries its title, status and slide count, and nothing else", async () => {
    state.who = WHO.member;
    const { meetings } = await call({ query: { orgId: ORG, with: "presentations" } });
    expect(meetings.find((m: any) => m.id === M.started).presentations).toEqual([{ id: D.open, title: "Budget 2027", status: "published", slideCount: 5 }]);
  });

  it("whoever works meetings gets every deck on each published meeting, drafts included, in order", async () => {
    for (const who of WORKERS) {
      state.who = who;
      expect(await mine()).toEqual({ [M.started]: [D.open, D.draft], [M.upcoming]: [D.early, D.earlyOn], [M.undated]: [D.early] });
    }
  });

  it("a meeting that does not reach the caller is absent, and so are its decks", async () => {
    state.db.hoa_meetings!.find((m) => m.id === M.started)!.target_audience = "owners";
    state.who = { ...WHO.member, residency: "tenant" } as Who;
    const decks = await mine();
    expect(Object.keys(decks)).not.toContain(M.started);
    expect(Object.values(decks).flat()).not.toContain(D.open);
    state.who = { ...WHO.member, residency: "owner" } as Who;
    expect((await mine())[M.started]).toEqual([D.open]);
  });

  it("the switch on shows a deck before its meeting; a meeting with the start in the past shows it with the switch off", async () => {
    state.who = WHO.member;
    state.db.hoa_presentations!.find((d) => d.id === D.early)!.show_before_meeting = true;
    expect((await mine())[M.upcoming]).toEqual([D.early, D.earlyOn]);
    state.db.hoa_presentations!.find((d) => d.id === D.early)!.show_before_meeting = false;
    state.db.hoa_meetings!.find((m) => m.id === M.upcoming)!.meeting_date = "2021-01-01T18:00:00Z";
    expect((await mine())[M.upcoming]).toEqual([D.early, D.earlyOn]);
  });

  it("without the flag the read is as before: no decks, no deck reads", async () => {
    state.who = WHO.member;
    const { meetings } = await call({ query: { orgId: ORG } });
    expect(meetings.every((m: any) => !("presentations" in m))).toBe(true);
  });

  it("someone outside the community gets a 403", async () => {
    state.who = WHO.outsider;
    await expect(mine()).rejects.toMatchObject({ statusCode: 403 });
  });
});
