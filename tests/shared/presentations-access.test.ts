/**
 * Who may work on presentations and who may open a deck
 * (docs/spec-meeting-presentations.md, "Who may do what").
 *
 * Two things must never collapse into one. Work comes from the `meetings`
 * area, not from a seat or an office: a board member with no grant is a
 * member here. And a member's view needs every switch: the deck published, a
 * published meeting carrying it, and that meeting started, unless the deck's
 * `show_before_meeting` is on.
 */

import { describe, it, expect } from "vitest";
import {
  NO_PRESENTATION_ACCESS,
  canWorkPresentations,
  decidePresentationAccess,
  hasMeetingStarted,
  isDeckOpenToMembers,
  type DeckMeetingState,
  type PresentationDeckState,
  type PresentationViewerHats,
} from "#core/shared/presentations/access";

const NOW = new Date("2026-12-10T18:00:00Z");
const BEFORE = "2026-12-10T17:00:00Z";
const AFTER = "2026-12-10T19:00:00Z";

const hats = (over: Partial<PresentationViewerHats> = {}): PresentationViewerHats => ({
  isAdmin: false,
  isMember: false,
  hasMeetingsGrant: false,
  helpsMeetings: false,
  ...over,
});

/** A meeting that started an hour ago, published or not. */
const started = (is_published = true): DeckMeetingState => ({ is_published, meeting_date: BEFORE });
const upcoming = (is_published = true): DeckMeetingState => ({ is_published, meeting_date: AFTER });
const undated = (is_published = true): DeckMeetingState => ({ is_published, meeting_date: null });

const deck = (status: string, meetings: DeckMeetingState[], show_before_meeting = false): PresentationDeckState => ({
  status,
  show_before_meeting,
  meetings,
});

const open = deck("published", [started()]);
const draft = deck("draft", [started()]);
const unattached = deck("published", []);
const onUnpublishedMeeting = deck("published", [started(false)]);
const beforeItsMeeting = deck("published", [upcoming()]);
const closedDecks = { draft, unattached, onUnpublishedMeeting, beforeItsMeeting, draftUnattached: deck("draft", []) };

const callers = {
  admin: hats({ isAdmin: true, isMember: true }),
  // A board seat is membership plus an office. Neither works the meetings area.
  boardSeat: hats({ isMember: true }),
  grantedManager: hats({ hasMeetingsGrant: true }),
  plainManager: hats(),
  helper: hats({ isMember: true, helpsMeetings: true }),
  member: hats({ isMember: true }),
  nonMember: hats(),
};

const decide = (who: PresentationViewerHats, state: PresentationDeckState) => decidePresentationAccess(who, state, NOW);

describe("work is whoever works the meetings area", () => {
  it("admin, a manager with the grant, and a helper may work", () => {
    expect(decide(callers.admin, open)).toEqual({ canWork: true, canView: true, via: "admin" });
    expect(decide(callers.grantedManager, open)).toEqual({ canWork: true, canView: true, via: "manager" });
    expect(decide(callers.helper, open)).toEqual({ canWork: true, canView: true, via: "helper" });
  });

  it("a board seat, a manager without the grant, a member and a non-member may not", () => {
    for (const who of ["boardSeat", "plainManager", "member", "nonMember"] as const) {
      expect(canWorkPresentations(callers[who])).toBe(false);
      expect(decide(callers[who], open).canWork).toBe(false);
      expect(decide(callers[who], open).via).toBeNull();
    }
  });

  it("reads drafts, unattached decks, decks on unpublished meetings and decks before their meeting", () => {
    for (const who of ["admin", "grantedManager", "helper"] as const) {
      for (const state of Object.values(closedDecks)) {
        expect(decide(callers[who], state).canView).toBe(true);
      }
    }
  });

  it("names the first reason in the gate's order", () => {
    expect(decide(hats({ isAdmin: true, hasMeetingsGrant: true, helpsMeetings: true }), draft).via).toBe("admin");
    expect(decide(hats({ hasMeetingsGrant: true, helpsMeetings: true }), draft).via).toBe("manager");
  });
});

describe("view is an active member, for a published deck on a published meeting that has started", () => {
  it("a member and a board seat may open it", () => {
    expect(decide(callers.member, open)).toEqual({ canWork: false, canView: true, via: null });
    expect(decide(callers.boardSeat, open).canView).toBe(true);
  });

  it("a non-member may not, and neither may a manager without the grant", () => {
    expect(decide(callers.nonMember, open)).toEqual(NO_PRESENTATION_ACCESS);
    expect(decide(callers.plainManager, open)).toEqual(NO_PRESENTATION_ACCESS);
    expect(decide(callers.nonMember, deck("published", [upcoming()], true))).toEqual(NO_PRESENTATION_ACCESS);
  });

  it("a member never sees a draft, whatever the switch says", () => {
    expect(decide(callers.member, draft).canView).toBe(false);
    expect(decide(callers.boardSeat, draft).canView).toBe(false);
    expect(decide(callers.member, deck("draft", [started()], true)).canView).toBe(false);
  });

  it("a member does not see a published deck attached to no meeting, switch off or on", () => {
    expect(decide(callers.member, unattached).canView).toBe(false);
    expect(decide(callers.member, deck("published", [], true)).canView).toBe(false);
  });

  it("a member does not see a deck whose only meeting is unpublished, switch off or on", () => {
    expect(decide(callers.member, onUnpublishedMeeting).canView).toBe(false);
    expect(decide(callers.member, deck("published", [started(false), upcoming(false)])).canView).toBe(false);
    expect(decide(callers.member, deck("published", [started(false)], true)).canView).toBe(false);
  });

  it("one published, started meeting among several is enough", () => {
    expect(decide(callers.member, deck("published", [started(false), upcoming(), started()])).canView).toBe(true);
  });

  it("only `true` publishes a meeting, and only `published` a deck", () => {
    expect(isDeckOpenToMembers({ status: "published", meetings: [{ is_published: null, meeting_date: BEFORE }, { meeting_date: BEFORE }] }, NOW)).toBe(false);
    expect(isDeckOpenToMembers({ status: null, meetings: [started()] }, NOW)).toBe(false);
    expect(isDeckOpenToMembers({ status: "Published", meetings: [started()] }, NOW)).toBe(false);
    expect(isDeckOpenToMembers(open, NOW)).toBe(true);
  });
});

describe("a member sees a deck only on a meeting that reaches them", () => {
  const unreached = (m: DeckMeetingState): DeckMeetingState => ({ ...m, reaches: false });

  it("a meeting that does not reach the caller does not count, started or with the switch on", () => {
    expect(decide(callers.member, deck("published", [unreached(started())])).canView).toBe(false);
    expect(decide(callers.boardSeat, deck("published", [unreached(started())])).canView).toBe(false);
    expect(decide(callers.member, deck("published", [unreached(upcoming())], true)).canView).toBe(false);
  });

  it("one meeting that reaches them is enough", () => {
    expect(decide(callers.member, deck("published", [unreached(started()), started()])).canView).toBe(true);
    expect(decide(callers.member, deck("published", [unreached(started()), { ...started(), reaches: true }])).canView).toBe(true);
  });

  it("reaching does not stand in for the other switches", () => {
    expect(decide(callers.member, deck("published", [unreached(started()), upcoming()])).canView).toBe(false);
    expect(decide(callers.member, deck("published", [{ ...started(false), reaches: true }])).canView).toBe(false);
    expect(decide(callers.member, deck("draft", [{ ...started(), reaches: true }])).canView).toBe(false);
  });

  it("absent or null counts as reaching: today every published meeting reaches every member", () => {
    expect(decide(callers.member, deck("published", [started()])).canView).toBe(true);
    expect(decide(callers.member, deck("published", [{ ...started(), reaches: null }])).canView).toBe(true);
  });

  it("never limits whoever works meetings", () => {
    for (const who of ["admin", "grantedManager", "helper"] as const) {
      expect(decide(callers[who], deck("published", [unreached(started())]))).toMatchObject({ canWork: true, canView: true });
    }
  });
});

describe("a member sees a deck once its meeting has started", () => {
  it("not before the meeting, with the switch off", () => {
    expect(decide(callers.member, beforeItsMeeting).canView).toBe(false);
    expect(decide(callers.boardSeat, beforeItsMeeting).canView).toBe(false);
  });

  it("from the meeting's start, and after it", () => {
    expect(isDeckOpenToMembers(deck("published", [{ is_published: true, meeting_date: NOW.toISOString() }]), NOW)).toBe(true);
    expect(decide(callers.member, open).canView).toBe(true);
    expect(isDeckOpenToMembers(beforeItsMeeting, new Date(AFTER))).toBe(true);
  });

  it("before the meeting when the switch is on", () => {
    expect(decide(callers.member, deck("published", [upcoming()], true)).canView).toBe(true);
  });

  it("the switch changes nothing once the meeting has started", () => {
    expect(decide(callers.member, deck("published", [started()], true)).canView).toBe(true);
    expect(decide(callers.member, deck("published", [started()], false)).canView).toBe(true);
  });

  it("only `true` turns the switch on", () => {
    expect(isDeckOpenToMembers({ status: "published", show_before_meeting: null, meetings: [upcoming()] }, NOW)).toBe(false);
    expect(isDeckOpenToMembers({ status: "published", meetings: [upcoming()] }, NOW)).toBe(false);
  });

  it("a meeting with no date has not started; the switch still opens it", () => {
    expect(hasMeetingStarted(undated(), NOW)).toBe(false);
    expect(decide(callers.member, deck("published", [undated()])).canView).toBe(false);
    expect(decide(callers.member, deck("published", [undated()], true)).canView).toBe(true);
  });

  it("a date that does not parse has not started", () => {
    expect(hasMeetingStarted({ is_published: true, meeting_date: "soon" }, NOW)).toBe(false);
    expect(hasMeetingStarted(started(), "not a time")).toBe(false);
  });

  it("takes now as a Date, an ISO string or milliseconds", () => {
    for (const now of [NOW, NOW.toISOString(), NOW.getTime()]) {
      expect(hasMeetingStarted(started(), now)).toBe(true);
      expect(hasMeetingStarted(upcoming(), now)).toBe(false);
    }
  });
});
