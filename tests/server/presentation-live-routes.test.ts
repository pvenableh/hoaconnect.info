/**
 * The poll live slide (docs/spec-meeting-presentations.md, "Live slides: the
 * poll kind"): adding one is for whoever works meetings and only with this
 * community's poll; reading one returns counts and never a voter, a member
 * gets what the polls page shows them, a draft poll's slide is not a member's,
 * and a poll that no longer exists reads as gone instead of failing the deck.
 * Run against the in-memory Directus.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ev, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { D, ORG, OTHER, POLL, S, WHO, areaGate, presentationsDb } from "./__fixtures__/presentations-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: WHO.admin, db: presentationsDb() };

type Call = (o: { query?: any; body?: any; params?: any }) => Promise<any>;
const route = async (path: string): Promise<Call> => {
  const handler = (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<any>;
  return (o) => handler(ev(o));
};

const THEIR_POLL = uuid(2410);
const CLOSED_POLL = uuid(2411);
const S_CLOSED = uuid(2210);
const OPTIONS = [
  { id: "a", label: "Earlier" },
  { id: "b", label: "Later" },
  { id: "c", label: "As is" },
];

/** An option as the slide gives it, from a plain option row: nothing rich. */
const plain = (o: { id: string; label: string }) => ({ ...o, summary: null, tags: [], cost: null, cost_note: null, image: null });

const WORKERS = [WHO.admin, WHO.manager, WHO.helper];
const NOT_WORKERS = [WHO.member, WHO.board, WHO.plainManager, WHO.outsider];

function liveDb(): Db {
  const db = presentationsDb();
  const open = db.hoa_polls!.find((p) => p.id === POLL.open)!;
  Object.assign(open, { options: OPTIONS, closes_at: "2999-01-01T00:00:00Z", allow_multiple: false });
  Object.assign(db.hoa_polls!.find((p) => p.id === POLL.draft)!, { options: OPTIONS });
  db.hoa_polls!.push(
    { id: CLOSED_POLL, organization: ORG, title: "Gate code", status: "closed", options: OPTIONS, closes_at: null },
    { id: THEIR_POLL, organization: OTHER, title: "Theirs", status: "open", options: OPTIONS }
  );
  // Every decision's options are rows; the JSON column is no longer read.
  let n = 0;
  db.hoa_poll_options = [POLL.open, POLL.draft, CLOSED_POLL, THEIR_POLL].flatMap((poll) =>
    OPTIONS.map((o, i) => ({
      id: uuid(2850 + n++),
      poll,
      organization: poll === THEIR_POLL ? OTHER : ORG,
      key: o.id,
      sort: i + 1,
      label: o.label,
      summary: null,
      tags: [],
      cost: null,
      cost_note: null,
    }))
  );
  db.hoa_presentation_slides!.push({
    id: S_CLOSED,
    presentation: D.open,
    organization: ORG,
    sort: 6,
    kind: "poll",
    file: null,
    width: null,
    height: null,
    alt_text: null,
    live_ref: CLOSED_POLL,
  });
  db.hoa_poll_votes = [
    { id: uuid(2601), poll: POLL.open, organization: ORG, option_id: "a", user: WHO.board.userId },
    { id: uuid(2602), poll: POLL.open, organization: ORG, option_id: "a", user: WHO.admin.userId },
    { id: uuid(2603), poll: POLL.open, organization: ORG, option_id: "b", user: uuid(8001) },
    { id: uuid(2604), poll: CLOSED_POLL, organization: ORG, option_id: "c", user: WHO.board.userId },
    // Another community's rows never count here.
    { id: uuid(2605), poll: POLL.open, organization: OTHER, option_id: "c", user: uuid(8002) },
  ];
  return db;
}

beforeAll(() => {
  stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireAreaWork", areaGate(state));
  vi.stubGlobal("readItemsBatch", async (specs: any) => (await import("#core/server/utils/directus-graphql")).readItemsBatchRest(specs));
});

beforeEach(() => {
  state.db = liveDb();
  state.who = WHO.admin;
});

describe("POST /api/org/presentations/:id/slides/live", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/presentations/[id]/slides/live.post");
  });
  const add = (body: Record<string, unknown>, id: string = D.loose) => call({ params: { id }, body: { orgId: ORG, kind: "poll", ...body } });

  it("refuses without a session, an orgId or the meetings area", async () => {
    state.who = WHO.nobody;
    await expect(add({ ref: POLL.open })).rejects.toMatchObject({ statusCode: 401 });
    state.who = WHO.admin;
    await expect(call({ params: { id: D.loose }, body: { kind: "poll", ref: POLL.open } })).rejects.toMatchObject({ statusCode: 400 });
    for (const who of NOT_WORKERS) {
      state.who = who;
      await expect(add({ ref: POLL.open }), JSON.stringify(who)).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("refuses a kind that is not live and a missing ref", async () => {
    await expect(add({ kind: "image", ref: POLL.open })).rejects.toMatchObject({ statusCode: 400 });
    await expect(add({ kind: "nope", ref: POLL.open })).rejects.toMatchObject({ statusCode: 400 });
    await expect(add({ ref: "" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(add({ ref: undefined })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("another community's poll, a poll that does not exist and another community's deck are 404, and nothing is stored", async () => {
    const before = state.db.hoa_presentation_slides!.length;
    await expect(add({ ref: THEIR_POLL })).rejects.toMatchObject({ statusCode: 404 });
    await expect(add({ ref: POLL.gone })).rejects.toMatchObject({ statusCode: 404 });
    await expect(add({ ref: POLL.open }, D.theirs)).rejects.toMatchObject({ statusCode: 404 });
    expect(state.db.hoa_presentation_slides!.length).toBe(before);
  });

  it("adds a poll slide at the end, with the poll's id and no file, for a poll of any status", async () => {
    for (const who of WORKERS) {
      state.who = who;
      const { slide } = await add({ ref: POLL.open }, D.open);
      expect(slide).toMatchObject({ kind: "poll", live_ref: POLL.open, file: null, sort: 7 });
      expect(state.db.hoa_presentation_slides!.find((s) => s.id === slide.id)).toMatchObject({ organization: ORG, presentation: D.open });
      state.db = liveDb();
    }
    await expect(add({ ref: POLL.draft })).resolves.toMatchObject({ slide: { kind: "poll", live_ref: POLL.draft, sort: 1 } });
    await expect(add({ ref: CLOSED_POLL })).resolves.toMatchObject({ slide: { kind: "poll", live_ref: CLOSED_POLL, sort: 2 } });
  });

  it("refuses the 201st slide", async () => {
    for (let i = 0; i < 200; i++) {
      state.db.hoa_presentation_slides!.push({ id: uuid(30000 + i), presentation: D.loose, organization: ORG, sort: i + 1, kind: "image", file: null, live_ref: null });
    }
    await expect(add({ ref: POLL.open })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("GET /api/org/presentations/:id/live/:slideId", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/presentations/[id]/live/[slideId].get");
  });
  const read = (slideId: string, id: string = D.open, orgId: string | null = ORG) => call({ params: { id, slideId }, query: { orgId: orgId ?? undefined } });

  it("refuses without a session or an orgId, and anyone with no place in the community", async () => {
    state.who = WHO.nobody;
    await expect(read(S.openPoll)).rejects.toMatchObject({ statusCode: 401 });
    state.who = WHO.admin;
    await expect(read(S.openPoll, D.open, null)).rejects.toMatchObject({ statusCode: 400 });
    for (const who of [WHO.outsider, WHO.plainManager]) {
      state.who = who;
      await expect(read(S.openPoll)).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("whoever works meetings gets the poll and its counts, in ballot order, and never a voter", async () => {
    for (const who of WORKERS) {
      state.who = who;
      const res = await read(S.openPoll);
      expect(res).toEqual({
        kind: "poll",
        poll: {
          id: POLL.open,
          kind: "poll",
          title: "Pool hours",
          status: "open",
          results_visibility: "after_vote",
          options: OPTIONS.map(plain),
          closes_at: "2999-01-01T00:00:00Z",
        },
        tally: {
          results: [
            { optionId: "a", label: "Earlier", count: 2, weight: 2 },
            { optionId: "b", label: "Later", count: 1, weight: 1 },
            { optionId: "c", label: "As is", count: 0, weight: 0 },
          ],
          votesCast: 3,
          weightVoted: 3,
          turnout: "3 people have voted",
          weighting: null,
        },
        viewer: { canWork: true, canVote: true, voted: who === WHO.admin },
      });
      const text = JSON.stringify(res);
      for (const userId of [WHO.board.userId, WHO.admin.userId, uuid(8001)]) expect(text).not.toContain(userId!);
    }
  });

  it("whoever works meetings reads a draft poll's slide", async () => {
    await expect(read(S.draftPoll)).resolves.toMatchObject({ poll: { id: POLL.draft, status: "draft" }, tally: { votesCast: 0 } });
  });

  it("a member who has not voted on an open poll gets no counts, as the polls page shows them none", async () => {
    state.who = WHO.member;
    const res = await read(S.openPoll);
    expect(res.tally).toEqual({ results: null, votesCast: 3, weightVoted: 3, turnout: "3 people have voted", weighting: null });
    expect(res.viewer).toEqual({ canWork: false, canVote: true, voted: false });
    expect(res.poll).toMatchObject({ id: POLL.open, options: OPTIONS.map(plain) });
  });

  it("a member who voted gets the running count, and a closed poll's result goes to every member", async () => {
    state.who = WHO.board;
    await expect(read(S.openPoll)).resolves.toMatchObject({ tally: { results: [{ count: 2 }, { count: 1 }, { count: 0 }] }, viewer: { canWork: false, voted: true } });
    state.who = WHO.member;
    const closed = await read(S_CLOSED);
    expect(closed.poll.status).toBe("closed");
    expect(closed.tally.results.map((r: any) => r.count)).toEqual([0, 0, 1]);
  });

  it("a draft poll's slide is a 404 for a member, as their deck read leaves it out", async () => {
    for (const who of [WHO.member, WHO.board]) {
      state.who = who;
      await expect(read(S.draftPoll)).rejects.toMatchObject({ statusCode: 404 });
    }
  });

  it("a poll that no longer exists reads as gone, not as an error", async () => {
    for (const who of [WHO.admin, WHO.member]) {
      state.who = who;
      await expect(read(S.gonePoll)).resolves.toMatchObject({ kind: "poll", poll: null, tally: null });
    }
  });

  it("a poll slide that names another community's poll reads as gone", async () => {
    state.db.hoa_presentation_slides!.find((s) => s.id === S.gonePoll)!.live_ref = THEIR_POLL;
    await expect(read(S.gonePoll)).resolves.toMatchObject({ poll: null, tally: null });
  });

  it("another community's deck, a slide of another deck, an image slide and a deck a member may not view are 404", async () => {
    for (const who of [WHO.admin, WHO.member]) {
      state.who = who;
      await expect(read(S.theirs, D.theirs)).rejects.toMatchObject({ statusCode: 404 });
      await expect(read(S.openPoll, D.earlyOn)).rejects.toMatchObject({ statusCode: 404 });
      await expect(read(S.a)).rejects.toMatchObject({ statusCode: 404 });
      await expect(read(uuid(9999))).rejects.toMatchObject({ statusCode: 404 });
    }
    // A poll slide on a draft deck: whoever works meetings reads it, a member does not.
    state.db.hoa_presentation_slides!.push({ id: uuid(2290), presentation: D.draft, organization: ORG, sort: 2, kind: "poll", file: null, live_ref: POLL.open });
    state.who = WHO.member;
    await expect(read(uuid(2290), D.draft)).rejects.toMatchObject({ statusCode: 404 });
    state.who = WHO.helper;
    await expect(read(uuid(2290), D.draft)).resolves.toMatchObject({ poll: { id: POLL.open } });
  });

  describe("a decision with option rows", () => {
    const IMG = uuid(2701);
    const rows = (poll: string) => [
      { id: uuid(2801), poll, organization: ORG, key: "a", sort: 2, label: "Sage", summary: "Soft green", tags: ["Low VOC"], cost: "1200.00", cost_note: "per floor" },
      { id: uuid(2802), poll, organization: ORG, key: "b", sort: 1, label: "Slate", summary: null, tags: [], cost: null, cost_note: null },
    ];

    it("shows the option rows in their order, with the rich fields and the first image through the asset proxy", async () => {
      state.db.hoa_poll_options = rows(POLL.open);
      state.db.hoa_poll_options_images = [
        { id: uuid(2901), hoa_poll_options_id: uuid(2801), directus_files_id: uuid(2702), sort: 2 },
        { id: uuid(2902), hoa_poll_options_id: uuid(2801), directus_files_id: IMG, sort: 1 },
      ];
      state.db.hoa_poll_votes = [
        { id: uuid(2611), poll: POLL.open, organization: ORG, option_id: "a", user: uuid(8001) },
        { id: uuid(2612), poll: POLL.open, organization: ORG, option_id: "b", user: uuid(8002) },
        { id: uuid(2613), poll: POLL.open, organization: ORG, option_id: "b", user: uuid(8003) },
      ];
      const res = await read(S.openPoll);
      expect(res.poll.options).toEqual([
        { id: "b", label: "Slate", summary: null, tags: [], cost: null, cost_note: null, image: null },
        { id: "a", label: "Sage", summary: "Soft green", tags: ["Low VOC"], cost: 1200, cost_note: "per floor", image: `/api/directus/assets/${IMG}` },
      ]);
      expect(res.tally.results).toEqual([
        { optionId: "b", label: "Slate", count: 2, weight: 2 },
        { optionId: "a", label: "Sage", count: 1, weight: 1 },
      ]);
    });

    it("a ballot sends options and turnout only until it closes, presenter included, and has nothing to reveal", async () => {
      const open = state.db.hoa_polls!.find((p) => p.id === POLL.open)!;
      Object.assign(open, { kind: "ballot", weighting: "unit", eligible_units: 4, eligible_weight: "4" });
      state.db.hoa_poll_options = rows(POLL.open);
      state.db.hoa_poll_eligible_units = ["U1", "U2", "U3", "U4"].map((unit, i) => ({ poll: POLL.open, organization: ORG, unit, unit_number: `${i + 1}A`, weight: "1" }));
      state.db.hoa_poll_votes = [
        { id: uuid(2621), poll: POLL.open, organization: ORG, option_id: "a", user: null, unit: "U1" },
        { id: uuid(2622), poll: POLL.open, organization: ORG, option_id: "a", user: null, unit: "U2" },
        { id: uuid(2623), poll: POLL.open, organization: ORG, option_id: "b", user: null, unit: "U3" },
      ];
      const { livePollNeedsReveal } = await import("#core/shared/presentations/live-poll");
      for (const who of [...WORKERS, WHO.member, WHO.board]) {
        state.who = who;
        const res = await read(S.openPoll);
        expect(res.poll).toMatchObject({ kind: "ballot", results_visibility: "after_close" });
        expect(res.tally).toEqual({ results: null, votesCast: 3, weightVoted: 3, turnout: "3 of 4 units have voted", weighting: "unit" });
        expect(livePollNeedsReveal(res, false)).toBe(false);
      }
      open.status = "closed";
      state.who = WHO.member;
      const closed = await read(S.openPoll);
      expect(closed.tally.results).toEqual([
        { optionId: "b", label: "Slate", count: 1, weight: 1 },
        { optionId: "a", label: "Sage", count: 2, weight: 2 },
      ]);
    });

    it("an after_close poll is turnout only until it closes, even for whoever works meetings and a voter", async () => {
      Object.assign(state.db.hoa_polls!.find((p) => p.id === POLL.open)!, { results_visibility: "after_close" });
      for (const who of [WHO.admin, WHO.board]) {
        state.who = who;
        const res = await read(S.openPoll);
        expect(res.tally).toMatchObject({ results: null, votesCast: 3, turnout: "3 people have voted" });
      }
    });
  });
});
