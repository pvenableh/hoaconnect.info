/**
 * Opening and closing decisions (docs/spec-decisions.md, "Opening a ballot"
 * and "Closing and the outcome"), against the in-memory community: the
 * preflight's counts and weighting, the refusal on partial weights, the frozen
 * eligibility list, the one close path (by hand and at the deadline) and its
 * ledger rows, and that a closed ballot never reopens.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FUTURE, ORG, PAST, WHO, decisionsDb, ev, stubDecisionGlobals, type DecisionState, type Who } from "./__fixtures__/decisions-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/decisions-db")).sdkMock());
vi.mock("#core/server/utils/member-names", () => ({
  ledgerActorFor: async () => ({ userId: "uAd", name: "Al Admin", email: null }),
}));

const state: DecisionState = { who: WHO.admin, db: decisionsDb(), notified: [] };

type Handler = (e: any) => Promise<any>;
let open: Handler;
let close: Handler;
let reopen: Handler;
let closeDueDecisions: typeof import("#core/server/utils/decision-close").closeDueDecisions;

beforeAll(async () => {
  await stubDecisionGlobals(state);
  vi.stubGlobal("requirePollManage", async () => {
    const w = state.who as Who;
    if (!(w.admin || w.board || w.feedback)) throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  });
  open = (await import("#core/server/api/org/polls/[id]/open.post")).default as Handler;
  close = (await import("#core/server/api/org/polls/close.post")).default as Handler;
  reopen = (await import("#core/server/api/org/polls/reopen.post")).default as Handler;
  closeDueDecisions = (await import("#core/server/utils/decision-close")).closeDueDecisions;
});

/** A draft ballot (quorum 50%, plurality) with two options. */
const draftBallot = (over: Record<string, unknown> = {}) => ({
  id: "draftballot",
  kind: "ballot",
  status: "draft",
  title: "Lobby paint",
  organization: ORG,
  closes_at: FUTURE,
  quorum_percent: "50",
  ...over,
});

beforeEach(() => {
  state.db = decisionsDb();
  state.db.hoa_polls!.push(draftBallot());
  state.db.hoa_poll_options!.push(
    { id: "db-oa", poll: "draftballot", organization: ORG, key: "a", sort: 1, label: "Sage" },
    { id: "db-ob", poll: "draftballot", organization: ORG, key: "b", sort: 2, label: "Slate" }
  );
  state.who = WHO.admin;
  state.notified = [];
  state.audited = [];
  state.announced = [];
});

const as = (who: Who) => {
  state.who = who;
};
const preflight = (id: string) => open(ev({ params: { id }, query: { confirm: "0" }, body: { orgId: ORG } }));
const confirm = (id: string) => open(ev({ params: { id }, query: { confirm: "1" }, body: { orgId: ORG } }));
const closeIt = (pollId: string) => close(ev({ body: { orgId: ORG, pollId } }));
const reopenIt = (pollId: string) => reopen(ev({ body: { orgId: ORG, pollId } }));
const pollRow = (id: string) => state.db.hoa_polls!.find((p) => p.id === id)!;
const eligible = (poll: string) => state.db.hoa_poll_eligible_units!.filter((e) => e.poll === poll);
const unit = (id: string) => state.db.hoa_units!.find((u) => u.id === id)!;
const castFor = (poll: string, unitId: string, option: string) =>
  state.db.hoa_poll_votes!.push({ id: `${poll}-${unitId}`, poll, organization: ORG, unit: unitId, user: null, option_id: option });

describe("POST /api/org/polls/:id/open — who and when", () => {
  it("only whoever runs decisions opens one; a foreign or missing id is 404", async () => {
    as(WHO.ownerA);
    await expect(preflight("draftballot")).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.board);
    await expect(preflight("draftballot")).resolves.toMatchObject({ opened: false });
    as(WHO.manager);
    await expect(preflight("draftballot")).resolves.toMatchObject({ opened: false });
    as(WHO.admin);
    await expect(preflight("foreign")).rejects.toMatchObject({ statusCode: 404 });
    await expect(preflight("nope")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("only a draft opens: open is 409, and a closed ballot can never be opened again", async () => {
    await expect(confirm("ballot")).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_open" } });
    pollRow("ballot").status = "closed";
    await expect(confirm("ballot")).rejects.toMatchObject({ statusCode: 409, data: { reason: "ballot_final" } });
    await expect(confirm("closed")).rejects.toMatchObject({ statusCode: 409, data: { reason: "closed" } });
  });

  it("refuses a draft with fewer than two options, a passed deadline, or multiple choice on a ballot", async () => {
    state.db.hoa_poll_options = state.db.hoa_poll_options!.filter((o) => o.id !== "db-ob");
    expect((await preflight("draftballot")).preflight).toMatchObject({ ok: false, reason: "options" });
    await expect(confirm("draftballot")).rejects.toMatchObject({ statusCode: 409, data: { reason: "options" } });
    state.db = decisionsDb();
    state.db.hoa_polls!.push(draftBallot({ closes_at: PAST }));
    state.db.hoa_poll_options!.push(
      { id: "x1", poll: "draftballot", organization: ORG, key: "a", sort: 1, label: "Sage" },
      { id: "x2", poll: "draftballot", organization: ORG, key: "b", sort: 2, label: "Slate" }
    );
    expect((await preflight("draftballot")).preflight).toMatchObject({ ok: false, reason: "deadline_passed" });
    pollRow("draftballot").closes_at = FUTURE;
    pollRow("draftballot").allow_multiple = true;
    expect((await preflight("draftballot")).preflight).toMatchObject({ ok: false, reason: "multiple" });
    expect(pollRow("draftballot").status).toBe("draft");
  });
});

describe("the ballot preflight", () => {
  it("counts every active unit, flags the ones with no owner on file, and writes nothing", async () => {
    const res = await preflight("draftballot");
    expect(res.opened).toBe(false);
    expect(res.preflight).toMatchObject({
      kind: "ballot",
      ok: true,
      options: 2,
      weighting: "unit",
      weightingSentence: "One vote per unit",
      eligibleUnits: 4, // U1–U4; U5 is inactive
      eligibleWeight: 4,
      totalWarning: null,
      unitsWithoutOwner: [{ id: "U4", unitNumber: "3D" }],
      ownerWarning: "1 unit has no owner on file and cannot vote until one is added. It stays on the list and counts toward quorum.",
      rulesSentence: "The option with the most votes is chosen; a tie decides nothing, provided at least 50% of the units vote.",
    });
    expect(res.preflight.entries).toBeUndefined();
    expect(eligible("draftballot")).toEqual([]);
    expect(pollRow("draftballot").status).toBe("draft");
    expect(state.announced).toEqual([]);
  });

  it("an ended owner link or an inactive owner is not an owner on file", async () => {
    // U2's owners are Cy and Di; end Cy's link and deactivate Di.
    for (const l of state.db.hoa_member_units!) if (l.unit_id === "U2" && l.member_id === "mC") l.end_date = "2021-01-01";
    state.db.hoa_members!.find((m) => m.id === "mD")!.status = "inactive";
    const res = await preflight("draftballot");
    expect(res.preflight.unitsWithoutOwner.map((u: any) => u.unitNumber)).toEqual(["2B", "3D"]);
  });

  it("states a threshold and the share of the vote under percentage weighting, and warns when weights do not total 100", async () => {
    Object.assign(pollRow("draftballot"), { threshold_percent: "66.67", threshold_base: "eligible" });
    for (const [id, w] of [["U1", "25"], ["U2", "25"], ["U3", "25"], ["U4", "24.98"]] as const) unit(id).voting_weight = w;
    const { preflight: pf } = await preflight("draftballot");
    expect(pf).toMatchObject({
      ok: true,
      weighting: "percentage",
      weightingSentence: "Weighted by percentage interest, total 99.9800%",
      eligibleWeight: 99.98,
      totalWarning: "Weights total 99.9800%",
      rulesSentence: "Passes if units holding at least 50% of the vote take part and one option gets at least 66.67% of the eligible vote.",
    });
  });

  it("refuses when some units have a weight and some do not, naming the ones without", async () => {
    unit("U1").voting_weight = "25";
    const { preflight: pf } = await preflight("draftballot");
    expect(pf).toMatchObject({ ok: false, reason: "partial" });
    expect(pf.units.map((u: any) => u.unitNumber)).toEqual(["2B", "3D", "10C"]);
    expect(pf.sentence).toContain("2B, 3D and 10C");
    await expect(confirm("draftballot")).rejects.toMatchObject({ statusCode: 409, data: { reason: "partial" } });
    expect(eligible("draftballot")).toEqual([]);
    expect(pollRow("draftballot").status).toBe("draft");
  });
});

describe("opening", () => {
  it("freezes the eligibility list with each unit's weight, records the totals, and announces it", async () => {
    const res = await confirm("draftballot");
    expect(res).toMatchObject({ opened: true, preflight: { ok: true, eligibleUnits: 4 } });
    expect(eligible("draftballot").map((e) => [e.unit, e.unit_number, e.weight, e.organization])).toEqual([
      ["U1", "1A", 1, ORG],
      ["U2", "2B", 1, ORG],
      ["U4", "3D", 1, ORG],
      ["U3", "10C", 1, ORG],
    ]);
    expect(pollRow("draftballot")).toMatchObject({
      status: "open",
      opened_at: res.openedAt,
      weighting: "unit",
      eligible_units: 4,
      eligible_weight: 4,
    });
    expect(state.announced).toEqual([[ORG, { collection: "hoa_polls", id: "draftballot" }, "opened"]]);
  });

  it("under percentage weighting freezes each unit's voting weight", async () => {
    for (const [id, w] of [["U1", "40"], ["U2", "30"], ["U3", "20"], ["U4", "10"]] as const) unit(id).voting_weight = w;
    await confirm("draftballot");
    expect(eligible("draftballot").map((e) => e.weight)).toEqual([40, 30, 10, 20]);
    expect(pollRow("draftballot")).toMatchObject({ weighting: "percentage", eligible_units: 4, eligible_weight: 100 });
  });

  it("the list stays frozen: a unit added or reweighted after opening changes nothing", async () => {
    await confirm("draftballot");
    state.db.hoa_units!.push({ id: "U6", organization: ORG, unit_number: "6F", status: "active", voting_weight: null });
    unit("U1").voting_weight = "50";
    castFor("draftballot", "U1", "a");
    const r = await closeIt("draftballot");
    expect(r.closed).toBe(true);
    const entry = state.audited!.at(-1);
    expect(entry.payload).toMatchObject({ eligible_units: 4, eligible_weight: 4, units_voted: 1, weight_voted: 1 });
  });

  it("replaces eligibility rows a failed open left behind, never adds to them", async () => {
    state.db.hoa_poll_eligible_units!.push({ id: "stale-1", poll: "draftballot", organization: ORG, unit: "U1", unit_number: "1A", weight: 1 });
    await confirm("draftballot");
    expect(eligible("draftballot")).toHaveLength(4);
    expect(eligible("draftballot").some((e) => e.id === "stale-1")).toBe(false);
  });

  it("a poll draft opens with opened_at and no eligibility list", async () => {
    pollRow("draft").closes_at = FUTURE;
    const res = await confirm("draft");
    expect(res).toMatchObject({ opened: true, preflight: { kind: "poll", ok: true, options: 2 } });
    expect(pollRow("draft")).toMatchObject({ status: "open", opened_at: res.openedAt });
    expect(pollRow("draft").weighting).toBeUndefined();
    expect(eligible("draft")).toEqual([]);
  });

  it("moves the ideas put to it to voting, in the same read, and says which", async () => {
    pollRow("draft").closes_at = FUTURE;
    state.db.hoa_ideas = [
      { id: "idea-1", organization: ORG, title: "Fence colour", status: "under_review", decision: "draft", user_created: "uB", status_changed_at: "2026-11-01T00:00:00.000Z" },
      { id: "idea-2", organization: ORG, title: "Done already", status: "done", decision: "draft", user_created: "uB" },
      { id: "idea-3", organization: ORG, title: "Another vote", status: "submitted", decision: "poll", user_created: "uB" },
    ];
    state.db.hoa_idea_supports = [{ id: "s-1", idea: "idea-1", organization: ORG, member: "mC", user: "uC" }];
    state.db.hoa_idea_events = [];
    const res = await confirm("draft");
    expect(res.ideasMoved).toEqual(["idea-1"]);
    expect(state.db.hoa_ideas.map((i) => i.status)).toEqual(["voting", "done", "submitted"]);
    expect(state.db.hoa_idea_events).toEqual([expect.objectContaining({ idea: "idea-1", from_status: "under_review", to_status: "voting", actor: null })]);
    expect(state.notified.map((n) => n.recipientUserIds)).toEqual([["uB"], ["uC"]]);
    expect(state.audited ?? []).toEqual([]);
  });
});

describe("closing by hand (POST /api/org/polls/close → closeDecision)", () => {
  it("tallies a ballot by unit from its frozen list and writes ballot_closed with counts only", async () => {
    castFor("ballot", "U1", "b");
    castFor("ballot", "U3", "a"); // not on the list: left out
    const res = await closeIt("ballot");
    expect(res).toMatchObject({
      closed: true,
      recorded: true,
      outcome: "Option 2, Option B, was chosen: 1 of 2 units voted, 1 of 1 vote",
    });
    expect(pollRow("ballot")).toMatchObject({ status: "closed" });
    expect(pollRow("ballot").closed_at).toBeTruthy();
    expect(state.audited).toHaveLength(1);
    const entry = state.audited![0];
    expect(entry).toMatchObject({ event_type: "ballot_closed", visibility: "owners", actor_name: "Al Admin" });
    expect(entry.payload).toEqual({
      organization_name: "Oak Court",
      poll_id: "ballot",
      title: "Elevator interiors",
      results: [
        { option: "Option A", units: 0, weight: 0 },
        { option: "Option B", units: 1, weight: 1 },
      ],
      units_voted: 1,
      weight_voted: 1,
      eligible_units: 2,
      eligible_weight: 2,
      weighting: "unit",
      quorum_percent: null,
      quorum_met: null,
      threshold_percent: null,
      threshold_base: "votes_cast",
      outcome: "chosen",
      chosen: "Option B",
      tied: null,
      outcome_sentence: "Option 2, Option B, was chosen: 1 of 2 units voted, 1 of 1 vote",
      closed_by: "hand",
      closed_scheduled_for: FUTURE,
    });
    // No unit, no member, no user anywhere in the row.
    expect(JSON.stringify(entry)).not.toMatch(/"U1"|"mA"|"uA"|Jane/);
    expect(state.announced).toEqual([[ORG, { collection: "hoa_polls", id: "ballot" }, "closed"]]);
  });

  it("decides on weight under percentage weighting, with quorum", async () => {
    Object.assign(pollRow("ballot"), { weighting: "percentage", eligible_weight: "100", quorum_percent: "50" });
    state.db.hoa_poll_eligible_units = [
      { poll: "ballot", organization: ORG, unit: "U1", unit_number: "1A", weight: "60" },
      { poll: "ballot", organization: ORG, unit: "U2", unit_number: "2B", weight: "40" },
    ];
    castFor("ballot", "U1", "b");
    castFor("ballot", "U2", "a");
    const res = await closeIt("ballot");
    expect(res.outcome).toBe(
      "Option 2, Option B, was chosen: units holding 100% of the vote took part (2 of 2 units), quorum of 50% met, 60% of the votes cast (1 unit)"
    );
    expect(state.audited![0].payload).toMatchObject({
      results: [
        { option: "Option A", units: 1, weight: 40 },
        { option: "Option B", units: 1, weight: 60 },
      ],
      quorum_met: true,
      weighting: "percentage",
    });
  });

  it("closing what is not open is a no-op; a foreign id is 404; someone who does not run decisions is 403", async () => {
    await closeIt("ballot");
    const writes = state.audited!.length;
    expect(await closeIt("ballot")).toMatchObject({ closed: false, recorded: false });
    expect(state.audited).toHaveLength(writes);
    await expect(closeIt("foreign")).rejects.toMatchObject({ statusCode: 404 });
    as(WHO.ownerA);
    await expect(closeIt("poll")).rejects.toMatchObject({ statusCode: 403 });
  });

  it("a poll writes poll_closed from its option rows", async () => {
    state.db.hoa_poll_votes!.push(
      { id: "v1", poll: "poll", organization: ORG, user: "uA", option_id: "a" },
      { id: "v2", poll: "poll", organization: ORG, user: "uB", option_id: "a" },
      { id: "v3", poll: "poll", organization: ORG, user: "uC", option_id: "b" }
    );
    await closeIt("poll");
    expect(state.audited![0]).toMatchObject({ event_type: "poll_closed" });
    expect(state.audited![0].payload).toMatchObject({
      results: [
        { option: "Option A", votes: 2 },
        { option: "Option B", votes: 1 },
      ],
      outcome: "Option A",
      votes_cast: 3,
      voters: 3,
    });
  });
});

describe("reopening", () => {
  it("a closed ballot cannot be reopened; a draft ballot opens only through /open", async () => {
    await closeIt("ballot");
    await expect(reopenIt("ballot")).rejects.toMatchObject({ statusCode: 409, data: { reason: "ballot_final" } });
    expect(pollRow("ballot").status).toBe("closed");
    await expect(reopenIt("draftballot")).rejects.toMatchObject({ statusCode: 409, data: { reason: "open_ballot" } });
    expect(pollRow("draftballot").status).toBe("draft");
  });

  it("a closed poll still reopens, writing poll_reopened with the result set aside", async () => {
    state.db.hoa_poll_votes!.push({ id: "v1", poll: "poll", organization: ORG, user: "uA", option_id: "b" });
    await closeIt("poll");
    const res = await reopenIt("poll");
    expect(res).toMatchObject({ reopened: true, recorded: true });
    // The close stamped closes_at with the close moment: kept, it would close again at the next tick.
    expect(pollRow("poll")).toMatchObject({ status: "open", closed_at: null, closes_at: null });
    expect(state.audited!.at(-1)).toMatchObject({ event_type: "poll_reopened", payload: { set_aside_outcome: "Option B" } });
  });

  it("a reopened poll keeps a deadline that is still ahead", async () => {
    Object.assign(pollRow("closed"), { closes_at: FUTURE });
    await reopenIt("closed");
    expect(pollRow("closed")).toMatchObject({ status: "open", closes_at: FUTURE });
  });
});

describe("auto-close in the reminder tick (closeDueDecisions)", () => {
  it("closes every open decision past its deadline as the system, and writes the ledger once", async () => {
    pollRow("ballot").closes_at = PAST;
    castFor("ballot", "U1", "a");
    const first = await closeDueDecisions({ org: "oak" });
    expect(first).toMatchObject({ due: 2, closed: 2, failed: 0 });
    expect(first.items.map((i) => i.id).sort()).toEqual(["ballot", "late"]);
    expect(pollRow("ballot").status).toBe("closed");
    expect(pollRow("late").status).toBe("closed");
    const ballotRow = state.audited!.find((e) => e.event_type === "ballot_closed");
    expect(ballotRow).toMatchObject({ actor_user: null, actor_name: "Decision deadline" });
    expect(ballotRow.payload).toMatchObject({ closed_by: "deadline", outcome: "chosen", chosen: "Option A" });
    expect(ballotRow.summary).toMatch(/^Ballot “Elevator interiors” closed at its deadline\. Option 1, Option A, was chosen/);
    // A deadline long gone is restamped so the "closed" reminder still goes out; the result is announced.
    expect(pollRow("ballot").closes_at).toBe(pollRow("ballot").closed_at);
    expect(state.announced!.map((a) => a[2])).toEqual(["closed", "closed"]);

    const again = await closeDueDecisions({ org: "oak" });
    expect(again).toMatchObject({ due: 0, closed: 0 });
    expect(state.audited).toHaveLength(2);
  });

  it("a dry run lists what is due and closes nothing; a future deadline is not due", async () => {
    const dry = await closeDueDecisions({ org: "oak", dry: true });
    expect(dry).toMatchObject({ due: 1, closed: 0, items: [{ id: "late", organization: ORG, closed: false }] });
    expect(pollRow("late").status).toBe("open");
    expect(state.audited).toEqual([]);
    // Another community's slug sees none of these.
    expect(await closeDueDecisions({ org: "elm", dry: true })).toMatchObject({ due: 0 });
  });
});

describe("PATCH /api/org/polls/:id — the deadline of an open decision", () => {
  let patch: Handler;
  beforeAll(async () => {
    patch = (await import("#core/server/api/org/polls/[id].patch")).default as Handler;
  });
  const LATER = "2099-06-01T00:00:00.000Z";
  const call = (id: string, body: Record<string, unknown>) => patch(ev({ params: { id }, body: { orgId: ORG, ...body } }));

  it("moves a ballot's deadline later and records it in the ledger, with no count", async () => {
    const res = await call("ballot", { closes_at: LATER });
    expect(res).toMatchObject({ extended: { from: FUTURE, to: LATER }, recorded: true });
    expect(state.db.hoa_polls!.find((p) => p.id === "ballot")!.closes_at).toBe(LATER);
    expect(state.audited).toHaveLength(1);
    const entry = state.audited![0];
    expect(entry).toMatchObject({ event_type: "ballot_extended", visibility: "owners", actor_name: "Al Admin" });
    expect(entry.payload).toEqual({ organization_name: "Oak Court", poll_id: "ballot", title: "Elevator interiors", previous_closes_at: FUTURE, closes_at: LATER });
  });

  it("never moves it earlier or removes it, and writes nothing when it is refused", async () => {
    await expect(call("ballot", { closes_at: "2098-01-01T00:00:00Z" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "deadline_earlier" } });
    await expect(call("ballot", { closes_at: null })).rejects.toMatchObject({ statusCode: 409, data: { reason: "deadline_earlier" } });
    expect(state.db.hoa_polls!.find((p) => p.id === "ballot")!.closes_at).toBe(FUTURE);
    expect(state.audited).toEqual([]);
  });

  it("a poll's later deadline is written without a ledger row", async () => {
    await expect(call("poll", { closes_at: LATER })).resolves.toMatchObject({ extended: { to: LATER }, recorded: null });
    expect(state.audited).toEqual([]);
  });

  it("the same deadline again changes nothing and records nothing", async () => {
    await expect(call("ballot", { closes_at: FUTURE })).resolves.toMatchObject({ extended: null, recorded: null });
    expect(state.audited).toEqual([]);
  });

  it("a closed decision's deadline does not move", async () => {
    await expect(call("closed", { closes_at: LATER })).rejects.toMatchObject({ statusCode: 409, data: { reason: "closed" } });
  });

  it("only whoever runs decisions moves one", async () => {
    state.who = WHO.ownerA;
    await expect(call("ballot", { closes_at: LATER })).rejects.toMatchObject({ statusCode: 403 });
  });
});
