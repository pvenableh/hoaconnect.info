/**
 * "Coming to a vote" (docs/spec-decision-track.md, slice 4): a draft shared
 * with the members it is put to. Read and asked about, never voted on, and its
 * options still change.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, WHO, decisionsDb, ev, stubDecisionGlobals, type DecisionState, type Who } from "./__fixtures__/decisions-db";
import { canSeeDecision } from "#core/shared/decisions/access";
import { normalizeOptions } from "#core/shared/decisions/editing";
import { trackFacts } from "#core/shared/track/facts";
import { trackOf } from "#core/shared/track/stage";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/decisions-db")).sdkMock());

const state: DecisionState = { who: WHO.ownerA, db: decisionsDb(), notified: [] };
type Handler = (e: any) => Promise<any>;
let get: Handler;
let share: Handler;
let vote: Handler;

beforeAll(async () => {
  await stubDecisionGlobals(state);
  get = (await import("#core/server/api/org/polls/[id].get")).default as Handler;
  share = (await import("#core/server/api/org/polls/[id]/share.post")).default as Handler;
  vote = (await import("#core/server/api/org/polls/[id]/vote.post")).default as Handler;
});
beforeEach(() => {
  state.db = decisionsDb();
});

const as = (who: Who) => {
  state.who = who;
};
const status = async (p: Promise<unknown>) => p.then(() => 200, (e: any) => e.statusCode);
const read = (who: Who) => {
  as(who);
  return get(ev({ params: { id: "draft" }, query: { orgId: ORG } }));
};
const setShared = (who: Who, shared: boolean, id = "draft") => {
  as(who);
  return share(ev({ params: { id }, body: { orgId: ORG, shared } }));
};

describe("sharing a draft", () => {
  it("lets members read it, not vote on it, until it is taken back", async () => {
    expect(await status(read(WHO.ownerA))).toBe(404);
    await setShared(WHO.admin, true);
    const answer = await read(WHO.ownerA);
    expect(answer.decision).toMatchObject({ status: "draft" });
    expect(answer.decision.shared_at).toBeTruthy();
    expect(answer.viewer.canVote).toBe(false);
    expect(trackOf(answer.track ?? { decision: null }).current).toBeDefined();
    as(WHO.ownerA);
    expect(await status(vote(ev({ params: { id: "draft" }, body: { orgId: ORG, optionIds: ["a"] } })))).not.toBe(200);
    expect(state.db.hoa_poll_votes).toEqual([]);
    await setShared(WHO.admin, false);
    expect(await status(read(WHO.ownerA))).toBe(404);
  });

  it("is for whoever runs decisions, on a draft", async () => {
    expect(await status(setShared(WHO.ownerA, true))).toBe(403);
    expect(await status(setShared(WHO.admin, true, "poll"))).toBe(409);
  });

  it("keeps to the audience", () => {
    const draft = { kind: "poll", status: "draft", target_audience: "board_members", shared_at: "2026-12-19T00:00:00Z" } as const;
    expect(canSeeDecision(draft, { runs: false, active: true, board: false, residency: "owner" })).toBe(false);
  });

  it("never gives a new option the key a question still names", () => {
    const out = normalizeOptions([{ key: "o1", label: "A" }, { label: "B" }], ["o2"]);
    expect(out.ok && out.value.map((o) => o.key)).toEqual(["o1", "o3"]);
  });

  it("says Coming to a vote on the track, and links the decision's page", () => {
    const view = { id: "d", title: "Rug", status: "draft", closes_at: null, shared_at: "2026-12-19", results: { turnout: { sentence: "" }, outcome: null } };
    const track = trackOf(trackFacts({ decision: { row: view, view } }, { runs: false, userId: "u", seesProjects: false }));
    expect(track.stages[1]!.sentence).toBe("Coming to a vote. Questions are open; voting has not opened.");
    expect(track.stages[1]!.record).not.toHaveProperty("draft");
  });
});
