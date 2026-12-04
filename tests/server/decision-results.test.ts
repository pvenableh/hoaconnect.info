/**
 * Results visibility (docs/spec-decisions.md, "Results visibility"): a ballot
 * and an `after_close` poll show turnout only until they close, to every hat,
 * the people running them included; an `after_vote` poll shows its tally once
 * the caller has voted, and throughout to whoever runs it; once closed,
 * everyone who sees it sees the tally and the outcome. Through GET /:id and
 * the pure view.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, WHO, decisionsDb, ev, stubDecisionGlobals, type DecisionState, type Who } from "./__fixtures__/decisions-db";
import { decisionView, resultsVisible, turnoutSentence } from "#core/shared/decisions/view";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/decisions-db")).sdkMock());

const state: DecisionState = { who: WHO.ownerA, db: decisionsDb(), notified: [] };
type Handler = (e: any) => Promise<any>;
let get: Handler;
let post: Handler;

beforeAll(async () => {
  await stubDecisionGlobals(state);
  get = (await import("#core/server/api/org/polls/[id].get")).default as Handler;
  post = (await import("#core/server/api/org/polls/[id]/vote.post")).default as Handler;
});

beforeEach(() => {
  state.db = decisionsDb();
  state.notified = [];
});

const as = (who: Who) => {
  state.who = who;
};
const read = async (id: string) => (await get(ev({ params: { id }, query: { orgId: ORG } }))).decision;
const vote = (id: string, optionIds: string[], extra: Record<string, unknown> = {}) =>
  post(ev({ params: { id }, body: { orgId: ORG, optionIds, ...extra } }));
const setStatus = (id: string, status: string) => {
  state.db.hoa_polls!.find((p) => p.id === id)!.status = status;
};

const EVERY_HAT = [WHO.ownerA, WHO.ownerB, WHO.ownerC, WHO.tenant, WHO.board, WHO.admin, WHO.manager];

describe("a ballot", () => {
  beforeEach(async () => {
    as(WHO.ownerA);
    await vote("ballot", ["a"]);
    as(WHO.ownerC);
    await vote("ballot", ["b"]);
  });

  it("shows turnout only before it closes, for every hat that sees it", async () => {
    for (const who of EVERY_HAT) {
      as(who);
      let d;
      try {
        d = await read("ballot");
      } catch (e: any) {
        // A tenant is not in a ballot's audience: it is absent for them.
        expect(who, String(e?.statusCode)).toBe(WHO.tenant);
        expect(e.statusCode).toBe(404);
        continue;
      }
      expect(d.results.visible, who.userId!).toBe(false);
      expect(d.results.options, who.userId!).toBeNull();
      expect(d.results.outcome, who.userId!).toBeNull();
      expect(d.results.turnout).toMatchObject({ voted: 2, eligibleUnits: 2, sentence: "2 of 2 units have voted" });
      expect(d.results_visibility).toBe("after_close");
    }
  });

  it("shows the tally and the outcome once closed", async () => {
    setStatus("ballot", "closed");
    as(WHO.board);
    const d = await read("ballot");
    expect(d.results.visible).toBe(true);
    expect(d.results.options.map((o: any) => [o.key, o.votes])).toEqual([["a", 1], ["b", 1]]);
    expect(d.results.outcome.outcome).toBe("tied");
  });
});

describe("an after_close poll", () => {
  it("shows turnout only until it closes, to voters and to whoever runs it", async () => {
    as(WHO.ownerA);
    await vote("afterclose", ["a"]);
    for (const who of [WHO.ownerA, WHO.tenant, WHO.board, WHO.admin, WHO.manager]) {
      as(who);
      const d = await read("afterclose");
      expect(d.results.visible, who.userId!).toBe(false);
      expect(d.results.options, who.userId!).toBeNull();
      expect(d.results.turnout.sentence).toBe("1 person has voted");
    }
    setStatus("afterclose", "closed");
    as(WHO.tenant);
    expect((await read("afterclose")).results.options.map((o: any) => o.votes)).toEqual([1, 0]);
  });
});

describe("an after_vote poll", () => {
  it("shows the tally to a member once they have voted, and to whoever runs it throughout", async () => {
    as(WHO.ownerA);
    await vote("poll", ["a"]);
    as(WHO.tenant);
    expect((await read("poll")).results.visible).toBe(false);
    as(WHO.board);
    expect((await read("poll")).results.visible).toBe(true);
    as(WHO.tenant);
    const answer = await vote("poll", ["b"]);
    expect(answer.decision.results.visible).toBe(true);
    expect(answer.decision.results.options.map((o: any) => o.votes)).toEqual([1, 1]);
  });

  it("never names who chose what, even to whoever runs it", async () => {
    as(WHO.ownerA);
    await vote("poll", ["a"]);
    as(WHO.admin);
    const text = JSON.stringify(await read("poll"));
    expect(text).not.toContain("uA");
    expect(text).not.toContain("mA");
    expect(text).not.toContain("Jane");
  });
});

describe("the pure rule", () => {
  const viewer = { runs: false, active: true, residency: "owner" as const, board: false };
  const caller = { viewer, userId: "u1", memberId: "m1", links: [], now: new Date("2026-12-03T00:00:00Z") };

  it("resultsVisible", () => {
    expect(resultsVisible({ kind: "ballot", status: "open" }, { runs: true, hasVoted: true })).toBe(false);
    expect(resultsVisible({ kind: "ballot", status: "closed" }, { runs: false, hasVoted: false })).toBe(true);
    expect(resultsVisible({ kind: "poll", status: "open", results_visibility: "after_close" }, { runs: true, hasVoted: true })).toBe(false);
    expect(resultsVisible({ kind: "poll", status: "open" }, { runs: false, hasVoted: false })).toBe(false);
    expect(resultsVisible({ kind: "poll", status: "open" }, { runs: false, hasVoted: true })).toBe(true);
    expect(resultsVisible({ kind: "poll", status: "open" }, { runs: true, hasVoted: false })).toBe(true);
  });

  it("a draft is absent for a member", () => {
    expect(decisionView({ decision: { id: "d", status: "draft" }, options: [], votes: [], eligible: [] }, caller)).toBeNull();
  });

  it("turnout under percentage weighting states the share of the vote", () => {
    expect(
      turnoutSentence({ kind: "ballot", voted: 17, eligibleUnits: 28, weightVoted: 61.25, eligibleWeight: 100, weighting: "percentage" })
    ).toBe("17 of 28 units have voted, 61.25% of the vote");
    expect(turnoutSentence({ kind: "poll", voted: 0, eligibleUnits: null, weightVoted: 0, eligibleWeight: null, weighting: null })).toBe(
      "Nobody has voted yet"
    );
  });
});

describe("GET /api/org/polls (the list)", () => {
  let list: Handler;
  let access: any;
  beforeAll(async () => {
    vi.stubGlobal("requirePollAccess", async () => access);
    // The list's batch, answered from the fixture: every poll of ORG, and the caller's membership.
    vi.stubGlobal("batchWithAccessSnapshot", async (_e: any, _org: string, specs: Record<string, any>) => {
      const db = state.db;
      const statuses: string[] = specs.polls_all.filter.status._in;
      const polls = db.hoa_polls!.filter((p) => p.organization === ORG && statuses.includes(p.status));
      const ids = new Set(polls.map((p) => p.id));
      const me = db.hoa_members!.filter((m) => m.user === state.who.userId).map((m) => ({
        ...m,
        member_type: state.who.residency === "none" ? null : state.who.residency,
        units: db.hoa_member_units!.filter((l) => l.member_id === m.id),
      }));
      return {
        polls_all: polls,
        polls_public: polls.filter((p) => p.status !== "draft"),
        dec_options: db.hoa_poll_options!.filter((o) => ids.has(o.poll)),
        dec_votes: db.hoa_poll_votes!.filter((v) => ids.has(v.poll)),
        dec_eligible: db.hoa_poll_eligible_units!.filter((e) => ids.has(e.poll)),
        dec_me: me,
      };
    });
    list = (await import("#core/server/api/org/polls/index.get")).default as Handler;
  });

  it("carries kind, turnout and the caller's state, and leaves out what the audience does not reach", async () => {
    as(WHO.ownerA);
    await vote("ballot", ["a"]);
    as(WHO.tenant);
    access = { canManage: false, canVote: true, isMember: true, isBoard: false, isAdmin: false, hasFeedbackGrant: false, viaGrant: false };
    const { polls } = await list(ev({ query: { orgId: ORG, statuses: "open,closed" } }));
    const ids = polls.map((p: any) => p.id);
    expect(ids).not.toContain("ballot");
    expect(ids).not.toContain("owners");
    expect(ids).toContain("poll");

    as(WHO.ownerB);
    const mine = (await list(ev({ query: { orgId: ORG, statuses: "open,closed" } }))).polls.find((p: any) => p.id === "ballot");
    expect(mine.kind).toBe("ballot");
    expect(mine.results).toMatchObject({ visible: false, options: null, turnout: { voted: 1 } });
    expect(mine.you.canVote).toBe(true);
    // The list carries no names: the unit's choice, without who set it.
    expect(mine.you.units[0].vote).toMatchObject({ optionId: "a", castBy: null });
  });
});

describe("From an idea (GET /api/org/polls/:id)", () => {
  const full = async (id: string) => get(ev({ params: { id }, query: { orgId: ORG } }));

  it("names the idea it was put from, read with the decision; null when there is none", async () => {
    as(WHO.ownerA);
    expect((await full("poll")).idea).toBeNull();
    state.db.hoa_ideas = [{ id: "idea-1", organization: ORG, title: "Repaint", decision: "poll", is_hidden: false, user_created: "uB", date_created: "2026-11-01" }];
    expect((await full("poll")).idea).toEqual({ id: "idea-1", title: "Repaint" });
  });

  it("a hidden idea only for whoever runs decisions and its author", async () => {
    state.db.hoa_ideas = [{ id: "idea-1", organization: ORG, title: "Repaint", decision: "poll", is_hidden: true, user_created: "uB", date_created: "2026-11-01" }];
    for (const [who, seen] of [[WHO.ownerA, false], [WHO.tenant, false], [WHO.ownerB, true], [WHO.admin, true], [WHO.manager, true]] as const) {
      as(who);
      expect((await full("poll")).idea, who.first_name).toEqual(seen ? { id: "idea-1", title: "Repaint" } : null);
    }
  });
});

describe("the body on the way out", () => {
  it("is sanitized again, so a row written around the routes cannot reach v-html as stored", async () => {
    as(WHO.ownerA);
    state.db.hoa_polls!.find((p) => p.id === "ballot")!.body = '<p onclick="steal()">Why<img src=x onerror=alert(1)></p><script>alert(1)</script>';
    expect((await read("ballot")).body).toBe("<p>Why</p>");
  });
});
