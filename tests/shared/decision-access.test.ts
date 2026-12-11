import { describe, expect, it } from "vitest";
import {
  ballotUnitsFor,
  canReopen,
  canRunDecisions,
  canSeeDecision,
  currentOwnedUnitIds,
  decideBallotVote,
  decidePollVote,
  decideWithdraw,
  decisionAudience,
  decisionViewerOf,
  isCurrentOwnerLink,
  pastDeadline,
  pollAudienceVotes,
  seesUnitVote,
  type DecisionViewer,
} from "#core/shared/decisions/access";
import { emptyRoleContext } from "#core/shared/roles/role-context";
import type { DecisionRow, OwnerLinkRow } from "#core/shared/decisions/records";

const NOW = new Date("2026-12-03T12:00:00Z");
const LATER = "2026-12-10T12:00:00Z";
const EARLIER = "2026-12-01T12:00:00Z";

const viewer = (over: Partial<DecisionViewer> = {}): DecisionViewer => ({
  runs: false,
  active: true,
  residency: "owner",
  board: false,
  ...over,
});

const OWNER = viewer();
const TENANT = viewer({ residency: "tenant" });
const BOARD_OWNER = viewer({ runs: true, board: true });
const BOARD_NO_RESIDENCY = viewer({ runs: true, board: true, residency: "none" });
const MANAGER = viewer({ runs: true, residency: "none" });
const PENDING_ADMIN = viewer({ runs: true, active: false, residency: "none" });
const INACTIVE_OWNER = viewer({ active: false });

const poll = (over: Partial<DecisionRow> = {}): DecisionRow => ({
  id: "p1",
  kind: "poll",
  status: "open",
  target_audience: "all",
  closes_at: LATER,
  ...over,
});
const ballot = (over: Partial<DecisionRow> = {}): DecisionRow => poll({ kind: "ballot", target_audience: null, ...over });

const owns = (unit: string, over: Partial<OwnerLinkRow> = {}): OwnerLinkRow => ({ unit_id: unit, member_type: "owner", end_date: null, ...over });

describe("run", () => {
  it("admin, board seat and whoever works feedback run decisions; a resident does not", () => {
    expect(canRunDecisions(BOARD_OWNER)).toBe(true);
    expect(canRunDecisions(MANAGER)).toBe(true);
    expect(canRunDecisions(PENDING_ADMIN)).toBe(true);
    expect(canRunDecisions(OWNER)).toBe(false);
    expect(canRunDecisions(TENANT)).toBe(false);
  });

  it("reads run from the role context: admin, board, or the feedback area", () => {
    const base = emptyRoleContext("org");
    expect(decisionViewerOf(base).runs).toBe(false);
    expect(decisionViewerOf({ ...base, hats: { ...base.hats, admin: true } }).runs).toBe(true);
    expect(decisionViewerOf({ ...base, active: true, hats: { ...base.hats, board: true } })).toMatchObject({ runs: true, board: true });
    const helper = { ...base, active: true, residency: "tenant" as const, areas: { ...base.areas, feedback: { canWork: true, isNotified: false } } };
    expect(decisionViewerOf(helper)).toEqual({ runs: true, active: true, residency: "tenant", board: false });
  });

  it("reopens a closed poll, never a closed ballot, and never for a resident", () => {
    expect(canReopen(poll({ status: "closed" }), BOARD_OWNER)).toBe(true);
    expect(canReopen(ballot({ status: "closed" }), BOARD_OWNER)).toBe(false);
    expect(canReopen(poll({ status: "open" }), BOARD_OWNER)).toBe(false);
    expect(canReopen(poll({ status: "closed" }), OWNER)).toBe(false);
  });
});

describe("see", () => {
  it("whoever runs sees every decision, drafts included", () => {
    expect(canSeeDecision(poll({ status: "draft" }), MANAGER)).toBe(true);
    expect(canSeeDecision(poll({ target_audience: "tenants" }), BOARD_OWNER)).toBe(true);
    expect(canSeeDecision(ballot({ status: "draft" }), PENDING_ADMIN)).toBe(true);
  });

  it("a member sees open and closed decisions whose audience reaches them, never a draft", () => {
    expect(canSeeDecision(poll(), OWNER)).toBe(true);
    expect(canSeeDecision(poll({ status: "closed" }), OWNER)).toBe(true);
    expect(canSeeDecision(poll({ status: "draft" }), OWNER)).toBe(false);
    expect(canSeeDecision(poll({ target_audience: "tenants" }), OWNER)).toBe(false);
    expect(canSeeDecision(poll({ target_audience: "tenants" }), TENANT)).toBe(true);
    expect(canSeeDecision(poll({ target_audience: "board_members" }), OWNER)).toBe(false);
  });

  it("a ballot is always aimed at owners, whatever target_audience says", () => {
    expect(decisionAudience(ballot({ target_audience: "all" }))).toBe("owners");
    expect(canSeeDecision(ballot({ target_audience: "all" }), TENANT)).toBe(false);
    expect(canSeeDecision(ballot(), OWNER)).toBe(true);
  });

  it("an inactive membership sees nothing", () => {
    expect(canSeeDecision(poll(), INACTIVE_OWNER)).toBe(false);
    expect(canSeeDecision(ballot(), INACTIVE_OWNER)).toBe(false);
  });

  it("an unknown status is not shown to a member", () => {
    expect(canSeeDecision(poll({ status: "archived" }), OWNER)).toBe(false);
  });
});

describe("vote on a poll", () => {
  it("an active member the audience reaches casts, then changes", () => {
    expect(decidePollVote(poll(), OWNER, false, NOW)).toEqual({ ok: true, action: "cast" });
    expect(decidePollVote(poll(), TENANT, true, NOW)).toEqual({ ok: true, action: "changed" });
    expect(decidePollVote(poll({ target_audience: "owners" }), OWNER, false, NOW).ok).toBe(true);
  });

  it("refuses outside the audience", () => {
    expect(decidePollVote(poll({ target_audience: "owners" }), TENANT, false, NOW)).toEqual({ ok: false, reason: "not_in_audience" });
    expect(decidePollVote(poll({ target_audience: "tenants" }), OWNER, false, NOW)).toEqual({ ok: false, reason: "not_in_audience" });
    expect(decidePollVote(poll({ target_audience: "nobody" }), OWNER, false, NOW)).toEqual({ ok: false, reason: "not_in_audience" });
  });

  it("running is not voting: a board seat or manager with no residency does not vote", () => {
    expect(decidePollVote(poll(), MANAGER, false, NOW)).toEqual({ ok: false, reason: "not_in_audience" });
    expect(decidePollVote(poll(), BOARD_NO_RESIDENCY, false, NOW)).toEqual({ ok: false, reason: "not_in_audience" });
    expect(pollAudienceVotes(poll(), BOARD_OWNER)).toBe(true);
  });

  it("a board-members poll is voted by the seat, residency aside", () => {
    const boardPoll = poll({ target_audience: "board_members" });
    expect(decidePollVote(boardPoll, BOARD_NO_RESIDENCY, false, NOW).ok).toBe(true);
    expect(decidePollVote(boardPoll, OWNER, false, NOW)).toEqual({ ok: false, reason: "not_in_audience" });
    expect(decidePollVote(boardPoll, MANAGER, false, NOW)).toEqual({ ok: false, reason: "not_in_audience" });
  });

  it("refuses a draft, a closed poll and a vote at or after the deadline", () => {
    expect(decidePollVote(poll({ status: "draft" }), OWNER, false, NOW)).toEqual({ ok: false, reason: "not_open" });
    expect(decidePollVote(poll({ status: "closed" }), OWNER, false, NOW)).toEqual({ ok: false, reason: "not_open" });
    expect(decidePollVote(poll({ closes_at: EARLIER }), OWNER, false, NOW)).toEqual({ ok: false, reason: "past_deadline" });
    expect(decidePollVote(poll({ closes_at: NOW.toISOString() }), OWNER, false, NOW)).toEqual({ ok: false, reason: "past_deadline" });
    expect(decidePollVote(poll({ closes_at: null }), OWNER, false, NOW).ok).toBe(true);
  });

  it("refuses an inactive membership", () => {
    expect(decidePollVote(poll(), INACTIVE_OWNER, false, NOW)).toEqual({ ok: false, reason: "inactive" });
  });

  it("refuses a ballot through the poll path", () => {
    expect(decidePollVote(ballot(), OWNER, false, NOW)).toEqual({ ok: false, reason: "wrong_kind" });
  });

  it("withdraws a poll vote while open; nothing to withdraw without one; never a ballot vote", () => {
    expect(decideWithdraw(poll(), OWNER, true, NOW)).toEqual({ ok: true });
    expect(decideWithdraw(poll(), OWNER, false, NOW)).toEqual({ ok: false, reason: "no_vote" });
    expect(decideWithdraw(poll({ status: "closed" }), OWNER, true, NOW)).toEqual({ ok: false, reason: "not_open" });
    expect(decideWithdraw(ballot(), OWNER, true, NOW)).toEqual({ ok: false, reason: "wrong_kind" });
  });

  it("reads the deadline: none and unreadable never pass", () => {
    expect(pastDeadline({ closes_at: null }, NOW)).toBe(false);
    expect(pastDeadline({ closes_at: "not a date" }, NOW)).toBe(false);
    expect(pastDeadline({ closes_at: EARLIER }, NOW)).toBe(true);
  });
});

describe("vote on a ballot", () => {
  const ELIGIBLE = ["u1", "u2", "u3"];
  const vote = (over: Partial<Parameters<typeof decideBallotVote>[0]> = {}) =>
    decideBallotVote({ decision: ballot(), viewer: OWNER, links: [owns("u1")], eligibleUnitIds: ELIGIBLE, votedUnitIds: [], setByOthersUnitIds: [], now: NOW, ...over });

  it("a current owner of an eligible unit casts its vote; the unit is picked for them when they own one", () => {
    expect(vote()).toEqual({ ok: true, unitId: "u1", action: "cast" });
    expect(vote({ unitId: "u1" })).toEqual({ ok: true, unitId: "u1", action: "cast" });
  });

  it("a co-owner changes the unit's vote: the unit already voted, whoever cast it", () => {
    expect(vote({ votedUnitIds: ["u1"] })).toEqual({ ok: true, unitId: "u1", action: "changed" });
  });

  it("an owner of two units votes for each separately and must pick one", () => {
    const links = [owns("u1"), owns("u2")];
    expect(vote({ links })).toEqual({ ok: false, reason: "choose_unit" });
    expect(vote({ links, unitId: "u2" })).toEqual({ ok: true, unitId: "u2", action: "cast" });
    expect(vote({ links, unitId: "u1", votedUnitIds: ["u2"] })).toEqual({ ok: true, unitId: "u1", action: "cast" });
    expect(ballotUnitsFor(links, ELIGIBLE, NOW)).toEqual(["u1", "u2"]);
  });

  it("an ended owner link does not vote; one ending later today still does", () => {
    expect(vote({ links: [owns("u1", { end_date: EARLIER })] })).toEqual({ ok: false, reason: "not_owner" });
    expect(vote({ links: [owns("u1", { end_date: NOW.toISOString() })] })).toEqual({ ok: false, reason: "not_owner" });
    expect(vote({ links: [owns("u1", { end_date: LATER })] }).ok).toBe(true);
  });

  it("a tenant link never votes on a ballot", () => {
    expect(vote({ viewer: TENANT, links: [owns("u1", { member_type: "tenant" })] })).toEqual({ ok: false, reason: "not_owner" });
  });

  it("refuses a unit the caller does not own, even one on the list", () => {
    expect(vote({ unitId: "u3" })).toEqual({ ok: false, reason: "not_owner" });
  });

  it("refuses a unit not on the eligibility list (added after opening)", () => {
    expect(vote({ links: [owns("u9")] })).toEqual({ ok: false, reason: "not_eligible" });
    expect(vote({ links: [owns("u1"), owns("u9")], unitId: "u9" })).toEqual({ ok: false, reason: "not_eligible" });
  });

  it("an owner added after opening votes for an eligible unit", () => {
    // The list freezes units, not owners: any CURRENT owner link counts.
    expect(vote({ links: [owns("u2")] })).toEqual({ ok: true, unitId: "u2", action: "cast" });
  });

  it("refuses an inactive membership, a draft, a closed ballot and a vote after the deadline", () => {
    expect(vote({ viewer: INACTIVE_OWNER })).toEqual({ ok: false, reason: "inactive" });
    expect(vote({ decision: ballot({ status: "draft" }) })).toEqual({ ok: false, reason: "not_open" });
    expect(vote({ decision: ballot({ status: "closed" }) })).toEqual({ ok: false, reason: "not_open" });
    expect(vote({ decision: ballot({ closes_at: EARLIER }), votedUnitIds: ["u1"] })).toEqual({ ok: false, reason: "past_deadline" });
  });

  it("refuses a poll through the ballot path", () => {
    expect(vote({ decision: poll() })).toEqual({ ok: false, reason: "wrong_kind" });
  });

  it("a board seat with no owner link does not vote on a ballot", () => {
    expect(vote({ viewer: BOARD_NO_RESIDENCY, links: [] })).toEqual({ ok: false, reason: "not_owner" });
  });
});

describe("owner links", () => {
  it("is current for an owner with no end date or an end after now", () => {
    expect(isCurrentOwnerLink(owns("u1"), NOW)).toBe(true);
    expect(isCurrentOwnerLink(owns("u1", { end_date: LATER }), NOW)).toBe(true);
    expect(isCurrentOwnerLink(owns("u1", { end_date: EARLIER }), NOW)).toBe(false);
    expect(isCurrentOwnerLink(owns("u1", { member_type: "tenant" }), NOW)).toBe(false);
    expect(isCurrentOwnerLink(owns("u1", { member_type: null }), NOW)).toBe(false);
  });

  it("lists owned units once each, from string or expanded refs", () => {
    expect(currentOwnedUnitIds([owns("u1"), owns("u1"), { unit_id: { id: "u2" }, member_type: "owner" }, owns("u3", { end_date: EARLIER })], NOW)).toEqual(["u1", "u2"]);
  });

  it("a unit's choice is seen by its current owners and no one else", () => {
    expect(seesUnitVote([owns("u1")], "u1", NOW)).toBe(true);
    expect(seesUnitVote([owns("u1", { end_date: EARLIER })], "u1", NOW)).toBe(false);
    expect(seesUnitVote([owns("u1", { member_type: "tenant" })], "u1", NOW)).toBe(false);
    expect(seesUnitVote([owns("u2")], "u1", NOW)).toBe(false);
    expect(seesUnitVote([], "u1", NOW)).toBe(false);
  });
});

describe("an owner's representative", () => {
  const ELIGIBLE = ["u1", "u2", "u3"];
  const rep = (unit: string, can_vote: boolean | null, over: Partial<OwnerLinkRow> = {}) =>
    owns(unit, { member_type: "representative", can_vote, ...over });
  const ask = (over: Partial<Parameters<typeof decideBallotVote>[0]> = {}) =>
    decideBallotVote({
      decision: ballot(),
      viewer: OWNER,
      links: [rep("u1", true)],
      eligibleUnitIds: ELIGIBLE,
      votedUnitIds: [],
      setByOthersUnitIds: [],
      now: NOW,
      ...over,
    });

  it("casts the unit's vote only with voting turned on", () => {
    expect(ask()).toEqual({ ok: true, unitId: "u1", action: "cast" });
    for (const off of [false, null]) {
      expect(ask({ viewer: viewer({ noVote: true }), links: [rep("u1", off)] })).toEqual({ ok: false, reason: "not_authorized" });
    }
    expect(ask({ links: [rep("u1", true, { end_date: EARLIER })] })).toEqual({ ok: false, reason: "not_owner" });
  });

  it("changes a vote they cast, never one somebody else set; an owner changes either", () => {
    expect(ask({ votedUnitIds: ["u1"] })).toEqual({ ok: true, unitId: "u1", action: "changed" });
    expect(ask({ votedUnitIds: ["u1"], setByOthersUnitIds: ["u1"] })).toEqual({ ok: false, reason: "set_by_other" });
    expect(ask({ links: [owns("u1")], votedUnitIds: ["u1"], setByOthersUnitIds: ["u1"] })).toEqual({ ok: true, unitId: "u1", action: "changed" });
  });

  it("someone who owns and represents the same unit votes as its owner", () => {
    expect(ask({ links: [rep("u1", false), owns("u1")], votedUnitIds: ["u1"], setByOthersUnitIds: ["u1"] })).toMatchObject({ ok: true });
  });

  it("without voting, sees an owners' poll and does not vote in any", () => {
    const quiet = viewer({ noVote: true });
    for (const audience of ["all", "owners"]) {
      expect(canSeeDecision(poll({ target_audience: audience }), quiet)).toBe(true);
      expect(decidePollVote(poll({ target_audience: audience }), quiet, false, NOW)).toEqual({ ok: false, reason: "not_authorized" });
    }
    expect(decidePollVote(poll({ target_audience: "tenants" }), quiet, false, NOW)).toEqual({ ok: false, reason: "not_in_audience" });
  });
});
