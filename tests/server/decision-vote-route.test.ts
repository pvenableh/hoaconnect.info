/**
 * POST and DELETE /api/org/polls/:id/vote (docs/spec-decisions.md, "Routes"
 * and "Who sees a vote"), against an in-memory community: who may vote, the
 * deterministic rows, the log, co-owner notices, and that a unit's choice
 * reaches its owners and no one else.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, TOKEN_USER, WHO, decisionsDb, ev, stubDecisionGlobals, type DecisionState, type Who } from "./__fixtures__/decisions-db";
import { ballotVoteId, pollVoteId } from "#core/server/utils/decision-ids";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/decisions-db")).sdkMock());

const state: DecisionState = { who: WHO.ownerA, db: decisionsDb(), notified: [] };

type Handler = (e: any) => Promise<any>;
let post: Handler;
let del: Handler;
let get: Handler;

beforeAll(async () => {
  await stubDecisionGlobals(state);
  post = (await import("#core/server/api/org/polls/[id]/vote.post")).default as Handler;
  del = (await import("#core/server/api/org/polls/[id]/vote.delete")).default as Handler;
  get = (await import("#core/server/api/org/polls/[id].get")).default as Handler;
});

beforeEach(() => {
  state.db = decisionsDb();
  state.who = WHO.ownerA;
  state.notified = [];
  state.failUserWrite = false;
});

const as = (who: Who) => {
  state.who = who;
};
const vote = (id: string, optionIds: string[], extra: Record<string, unknown> = {}) =>
  post(ev({ params: { id }, body: { orgId: ORG, optionIds, ...extra } }));
const withdraw = (id: string) => del(ev({ params: { id }, query: { orgId: ORG } }));
const read = (id: string) => get(ev({ params: { id }, query: { orgId: ORG } }));
const votes = (poll: string) => state.db.hoa_poll_votes!.filter((v) => v.poll === poll);
const log = (poll: string) => state.db.hoa_poll_vote_log!.filter((l) => l.poll === poll);

describe("who may vote", () => {
  it("401 without a session, 400 without a community", async () => {
    as(WHO.nobody);
    await expect(vote("poll", ["a"])).rejects.toMatchObject({ statusCode: 401 });
    as(WHO.ownerA);
    await expect(post(ev({ params: { id: "poll" }, body: { optionIds: ["a"] } }))).rejects.toMatchObject({ statusCode: 400 });
  });

  it("403 for someone with no membership here", async () => {
    as(WHO.outsider);
    await expect(vote("poll", ["a"])).rejects.toMatchObject({ statusCode: 403 });
  });

  it("404 for another community's decision, a draft, or one the audience does not reach", async () => {
    await expect(vote("foreign", ["a"])).rejects.toMatchObject({ statusCode: 404 });
    await expect(vote("draft", ["a"])).rejects.toMatchObject({ statusCode: 404 });
    as(WHO.tenant);
    await expect(vote("owners", ["a"])).rejects.toMatchObject({ statusCode: 404 });
    await expect(vote("ballot", ["a"])).rejects.toMatchObject({ statusCode: 404 });
  });

  it("refuses a closed decision and one past its deadline, whatever its status says", async () => {
    await expect(vote("closed", ["a"])).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_open" } });
    await expect(vote("late", ["a"])).rejects.toMatchObject({ statusCode: 409, data: { reason: "past_deadline" } });
    expect(votes("late")).toEqual([]);
  });

  it("running is not voting: a board seat or manager with no residency is refused", async () => {
    for (const who of [WHO.board, WHO.manager, WHO.admin]) {
      as(who);
      await expect(vote("poll", ["a"]), who.userId!).rejects.toMatchObject({ statusCode: 403, data: { reason: "not_in_audience" } });
    }
  });

  it("refuses an option that is not on the decision, and two on a single-choice poll", async () => {
    await expect(vote("poll", ["zzz"])).rejects.toMatchObject({ statusCode: 400 });
    await expect(vote("poll", ["a", "b"])).rejects.toMatchObject({ statusCode: 400 });
    await expect(vote("poll", [])).rejects.toMatchObject({ statusCode: 400 });
  });

  it("ballot: an ended owner link, a tenant and a unit not on the list are refused", async () => {
    as(WHO.endedOwner);
    await expect(vote("ballot", ["a"])).rejects.toMatchObject({ statusCode: 404 });
    as(WHO.ownerC);
    await expect(vote("ballot", ["a"], { unitId: "U3" })).rejects.toMatchObject({ statusCode: 403, data: { reason: "not_eligible" } });
    await expect(vote("ballot", ["a"], { unitId: "U1" })).rejects.toMatchObject({ statusCode: 403, data: { reason: "not_owner" } });
  });
});

describe("a poll", () => {
  it("casts the member's vote with a deterministic id, stamped with the voter, and logs it", async () => {
    const res = await vote("poll", ["a"]);
    expect(res.action).toBe("cast");
    expect(votes("poll")).toEqual([
      expect.objectContaining({ id: pollVoteId("poll", "mA"), option_id: "a", user: "uA", cast_by: "mA", organization: ORG }),
    ]);
    expect(log("poll")).toEqual([expect.objectContaining({ member: "mA", unit: null, action: "cast", option_ids: ["a"] })]);
    expect(res.decision.you.mine.optionIds).toEqual(["a"]);
  });

  it("changes it in place before close, then withdraws it, logging each", async () => {
    await vote("poll", ["a"]);
    const changed = await vote("poll", ["b"]);
    expect(changed.action).toBe("changed");
    expect(votes("poll")).toEqual([expect.objectContaining({ id: pollVoteId("poll", "mA"), option_id: "b", user: "uA" })]);
    const gone = await withdraw("poll");
    expect(gone.action).toBe("withdrawn");
    expect(votes("poll")).toEqual([]);
    expect(log("poll").map((l) => l.action)).toEqual(["cast", "changed", "withdrawn"]);
    expect(gone.decision.you.mine).toBeNull();
  });

  it("the same choice again writes nothing", async () => {
    await vote("poll", ["a"]);
    const again = await vote("poll", ["a"]);
    expect(again.action).toBeNull();
    expect(log("poll")).toHaveLength(1);
  });

  it("replaces a row written from the browser before (random id) with the deterministic one", async () => {
    state.db.hoa_poll_votes!.push({ id: "old-row", poll: "poll", organization: ORG, option_id: "a", user: "uA" });
    const res = await vote("poll", ["b"]);
    expect(res.action).toBe("changed");
    expect(votes("poll").map((v) => v.id)).toEqual([pollVoteId("poll", "mA")]);
  });

  it("a multiple-choice poll takes the whole new choice", async () => {
    await vote("multi", ["a", "b"]);
    expect(votes("multi").map((v) => v.id).sort()).toEqual([pollVoteId("multi", "mA", "a"), pollVoteId("multi", "mA", "b")].sort());
    expect(votes("multi").every((v) => v.user === "uA")).toBe(true);
    await vote("multi", ["b"]);
    expect(votes("multi").map((v) => v.option_id)).toEqual(["b"]);
  });

  it("refuses a change after the deadline", async () => {
    await vote("poll", ["a"]);
    state.db.hoa_polls!.find((p) => p.id === "poll")!.closes_at = "2020-01-01T00:00:00.000Z";
    await expect(vote("poll", ["b"])).rejects.toMatchObject({ statusCode: 409, data: { reason: "past_deadline" } });
    await expect(withdraw("poll")).rejects.toMatchObject({ statusCode: 409 });
  });

  it("withdrawing with no vote is refused", async () => {
    await expect(withdraw("poll")).rejects.toMatchObject({ statusCode: 409 });
  });

  it("a row whose voter cannot be set is removed, not left stamped with the app's user", async () => {
    state.failUserWrite = true;
    await expect(vote("poll", ["a"])).rejects.toThrow();
    expect(votes("poll")).toEqual([]);
    expect(state.db.hoa_poll_votes!.some((v) => v.user === TOKEN_USER)).toBe(false);
  });

  it("reads options from rows only: the JSON list a poll once carried is not an option (step 6)", async () => {
    await expect(vote("legacy", ["o2"])).rejects.toMatchObject({ statusCode: 400 });
    expect(votes("legacy")).toEqual([]);
  });
});

describe("a ballot", () => {
  it("casts the unit's vote: no user on the row, who cast it, the log, and the co-owner told", async () => {
    const res = await vote("ballot", ["a"]);
    expect(res.action).toBe("cast");
    expect(votes("ballot")).toEqual([
      expect.objectContaining({ id: ballotVoteId("ballot", "U1"), unit: "U1", option_id: "a", cast_by: "mA", user: null }),
    ]);
    expect(log("ballot")).toEqual([expect.objectContaining({ unit: "U1", member: "mA", action: "cast", option_ids: ["a"] })]);
    // ownerB and ownerTwo own U1 too; the tenant and the ended owner are not told.
    expect(state.notified).toHaveLength(1);
    expect(state.notified[0].recipientUserIds.sort()).toEqual(["uB", "uD"]);
    expect(state.notified[0].subject).toBe("Jane Ames cast your unit's vote on Elevator interiors to Option A");
  });

  it("a co-owner changes it before the deadline; the latest change stands", async () => {
    await vote("ballot", ["a"]);
    as(WHO.ownerB);
    const res = await vote("ballot", ["b"]);
    expect(res.action).toBe("changed");
    expect(votes("ballot")).toEqual([expect.objectContaining({ id: ballotVoteId("ballot", "U1"), option_id: "b", cast_by: "mB", user: null })]);
    expect(log("ballot").map((l) => [l.member, l.action])).toEqual([["mA", "cast"], ["mB", "changed"]]);
    expect(state.notified[1].subject).toBe("Bo Bell changed your unit's vote on Elevator interiors to Option B");
    expect(state.notified[1].recipientUserIds.sort()).toEqual(["uA", "uD"]);
  });

  it("two owners racing on one unit make one row; the second is a change", async () => {
    const a = vote("ballot", ["a"]);
    as(WHO.ownerB);
    const b = vote("ballot", ["b"]);
    const [ra, rb] = await Promise.all([a, b]);
    expect([ra.action, rb.action].sort()).toEqual(["cast", "changed"]);
    expect(votes("ballot")).toHaveLength(1);
    expect(votes("ballot")[0].user).toBeNull();
    expect(log("ballot").map((l) => l.action).sort()).toEqual(["cast", "changed"]);
  });

  it("refuses a change after the deadline, and never a withdrawal", async () => {
    await vote("ballot", ["a"]);
    await expect(withdraw("ballot")).rejects.toMatchObject({ statusCode: 409 });
    state.db.hoa_polls!.find((p) => p.id === "ballot")!.closes_at = "2020-01-01T00:00:00.000Z";
    await expect(vote("ballot", ["b"])).rejects.toMatchObject({ statusCode: 409, data: { reason: "past_deadline" } });
    expect(votes("ballot")[0].option_id).toBe("a");
  });

  it("refuses two options on a ballot", async () => {
    await expect(vote("ballot", ["a", "b"])).rejects.toMatchObject({ statusCode: 400 });
  });

  it("an owner of two eligible units picks one", async () => {
    as(WHO.ownerTwo);
    await expect(vote("ballot", ["a"])).rejects.toMatchObject({ statusCode: 400, data: { reason: "choose_unit" } });
    await vote("ballot", ["a"], { unitId: "U2" });
    await vote("ballot", ["b"], { unitId: "U1" });
    expect(votes("ballot").map((v) => [v.unit, v.option_id]).sort()).toEqual([["U1", "b"], ["U2", "a"]]);
  });

  it("the unit's choice, who cast it and its log reach its owners, and no one else", async () => {
    await vote("ballot", ["a"]);
    as(WHO.ownerB);
    const mine = (await read("ballot")).decision;
    expect(mine.you.units).toEqual([
      expect.objectContaining({
        unitId: "U1",
        unitNumber: "1A",
        vote: expect.objectContaining({ optionId: "a", castBy: "Jane Ames" }),
        log: [expect.objectContaining({ action: "cast", by: "Jane Ames", optionIds: ["a"] })],
      }),
    ]);

    for (const who of [WHO.ownerC, WHO.board, WHO.admin, WHO.manager]) {
      as(who);
      const seen = (await read("ballot")).decision;
      const text = JSON.stringify(seen);
      expect(text, who.userId!).not.toContain("Jane");
      expect(text, who.userId!).not.toContain("mA");
      expect(seen.you.units.every((u: any) => u.unitId !== "U1"), who.userId!).toBe(true);
      expect(seen.results.options, who.userId!).toBeNull();
      expect(seen.results.turnout.sentence).toBe("1 of 2 units has voted");
    }
  });
});

describe("an owner's representative on a ballot", () => {
  const REP: Who = { userId: "uR", memberId: "mR", first_name: "Sam", last_name: "Hale", active: true, residency: "owner" };
  const join = (can_vote: boolean | null) => {
    state.db.hoa_members!.push({ id: "mR", user: "uR", organization: ORG, status: "active", first_name: "Sam", last_name: "Hale" });
    state.db.hoa_member_units!.push({ unit_id: "U1", member_type: "representative", can_vote, end_date: null, member_id: "mR" });
  };

  it("casts the unit's one vote and its owners are told; an owner changes it, and then it stands", async () => {
    join(true);
    as(REP);
    expect((await vote("ballot", ["a"])).action).toBe("cast");
    expect(state.notified[0].recipientUserIds.sort()).toEqual(["uA", "uB", "uD"]);
    expect((await vote("ballot", ["b"])).action).toBe("changed");

    as(WHO.ownerA);
    expect((await vote("ballot", ["a"])).action).toBe("changed");
    expect(state.notified[2].recipientUserIds).toContain("uR");

    as(REP);
    await expect(vote("ballot", ["b"])).rejects.toMatchObject({ statusCode: 403, data: { reason: "set_by_other" } });
    expect(votes("ballot")).toEqual([expect.objectContaining({ unit: "U1", option_id: "a", cast_by: "mA" })]);
    const you = (await read("ballot")).decision.you;
    expect(you).toMatchObject({ canVote: false, refusal: "set_by_other" });
    expect(you.units[0].vote).toMatchObject({ optionId: "a", castBy: "Jane Ames" });
  });

  it("racing an owner, never overrules them", async () => {
    // The owner's row landed after the representative's request read none.
    await vote("ballot", ["a"]);
    const { writeBallotVote } = await import("#core/server/utils/decision-votes");
    const late = { orgId: ORG, pollId: "ballot", unitId: "U1", optionId: "b", memberId: "mR", existing: null, now: new Date() };
    await expect(writeBallotVote({ ...late, isOwner: false })).rejects.toMatchObject({ data: { reason: "set_by_other" } });
    expect(votes("ballot")).toEqual([expect.objectContaining({ option_id: "a", cast_by: "mA" })]);
  });

  it("without voting sees the ballot, not the unit's choice, and is refused; nor is told of votes", async () => {
    join(false);
    await vote("ballot", ["a"]);
    expect(state.notified[0].recipientUserIds).not.toContain("uR");
    as(REP);
    const seen = (await read("ballot")).decision;
    expect(seen.you).toMatchObject({ canVote: false, refusal: "not_authorized", units: [] });
    expect(JSON.stringify(seen)).not.toContain("Jane");
    await expect(vote("ballot", ["b"])).rejects.toMatchObject({ statusCode: 403, data: { reason: "not_authorized" } });
    await expect(vote("poll", ["a"])).rejects.toMatchObject({ statusCode: 403, data: { reason: "not_authorized" } });
  });
});
