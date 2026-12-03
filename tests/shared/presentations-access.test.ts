/**
 * Who may work on presentations and who may open a deck
 * (docs/spec-meeting-presentations.md, "Who may do what").
 *
 * Two things must never collapse into one. Work comes from the `meetings`
 * area, not from a seat or an office: a board member with no grant is a
 * member here. And a member's view needs BOTH switches: the deck published
 * and a published meeting carrying it.
 */

import { describe, it, expect } from "vitest";
import {
  NO_PRESENTATION_ACCESS,
  canWorkPresentations,
  decidePresentationAccess,
  isDeckOpenToMembers,
  type PresentationDeckState,
  type PresentationViewerHats,
} from "#core/shared/presentations/access";

const hats = (over: Partial<PresentationViewerHats> = {}): PresentationViewerHats => ({
  isAdmin: false,
  isMember: false,
  hasMeetingsGrant: false,
  helpsMeetings: false,
  ...over,
});

const deck = (status: string, ...meetings: boolean[]): PresentationDeckState => ({
  status,
  meetings: meetings.map((is_published) => ({ is_published })),
});

const open = deck("published", true);
const draft = deck("draft", true);
const unattached = deck("published");
const onUnpublishedMeeting = deck("published", false);
const closedDecks = { draft, unattached, onUnpublishedMeeting, draftUnattached: deck("draft") };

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

describe("work is whoever works the meetings area", () => {
  it("admin, a manager with the grant, and a helper may work", () => {
    expect(decidePresentationAccess(callers.admin, open)).toEqual({ canWork: true, canView: true, via: "admin" });
    expect(decidePresentationAccess(callers.grantedManager, open)).toEqual({ canWork: true, canView: true, via: "manager" });
    expect(decidePresentationAccess(callers.helper, open)).toEqual({ canWork: true, canView: true, via: "helper" });
  });

  it("a board seat, a manager without the grant, a member and a non-member may not", () => {
    for (const who of ["boardSeat", "plainManager", "member", "nonMember"] as const) {
      expect(canWorkPresentations(callers[who])).toBe(false);
      expect(decidePresentationAccess(callers[who], open).canWork).toBe(false);
      expect(decidePresentationAccess(callers[who], open).via).toBeNull();
    }
  });

  it("reads drafts, unattached decks and decks on unpublished meetings", () => {
    for (const who of ["admin", "grantedManager", "helper"] as const) {
      for (const state of Object.values(closedDecks)) {
        expect(decidePresentationAccess(callers[who], state).canView).toBe(true);
      }
    }
  });

  it("names the first reason in the gate's order", () => {
    expect(decidePresentationAccess(hats({ isAdmin: true, hasMeetingsGrant: true, helpsMeetings: true }), draft).via).toBe("admin");
    expect(decidePresentationAccess(hats({ hasMeetingsGrant: true, helpsMeetings: true }), draft).via).toBe("manager");
  });
});

describe("view is an active member, for a published deck on a published meeting", () => {
  it("a member and a board seat may open it", () => {
    expect(decidePresentationAccess(callers.member, open)).toEqual({ canWork: false, canView: true, via: null });
    expect(decidePresentationAccess(callers.boardSeat, open).canView).toBe(true);
  });

  it("a non-member may not, and neither may a manager without the grant", () => {
    expect(decidePresentationAccess(callers.nonMember, open)).toEqual(NO_PRESENTATION_ACCESS);
    expect(decidePresentationAccess(callers.plainManager, open)).toEqual(NO_PRESENTATION_ACCESS);
  });

  it("a member never sees a draft", () => {
    expect(decidePresentationAccess(callers.member, draft).canView).toBe(false);
    expect(decidePresentationAccess(callers.boardSeat, draft).canView).toBe(false);
  });

  it("a member does not see a published deck attached to no meeting", () => {
    expect(decidePresentationAccess(callers.member, unattached).canView).toBe(false);
  });

  it("a member does not see a deck whose only meeting is unpublished", () => {
    expect(decidePresentationAccess(callers.member, onUnpublishedMeeting).canView).toBe(false);
    expect(decidePresentationAccess(callers.member, deck("published", false, false)).canView).toBe(false);
  });

  it("one published meeting among several is enough", () => {
    expect(decidePresentationAccess(callers.member, deck("published", false, true)).canView).toBe(true);
  });

  it("only `true` publishes a meeting, and only `published` a deck", () => {
    expect(isDeckOpenToMembers({ status: "published", meetings: [{ is_published: null }, {}] })).toBe(false);
    expect(isDeckOpenToMembers({ status: null, meetings: [{ is_published: true }] })).toBe(false);
    expect(isDeckOpenToMembers({ status: "Published", meetings: [{ is_published: true }] })).toBe(false);
    expect(isDeckOpenToMembers(open)).toBe(true);
  });
});
