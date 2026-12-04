/**
 * A meeting's decks (core/shared/presentations/meeting-decks.ts): what a valid
 * list is, what a save writes, and which decks each caller gets under a meeting.
 */
import { describe, it, expect } from "vitest";
import {
  meetingDeckListProblem,
  meetingDecksFor,
  meetingDecksOf,
  planMeetingDecks,
  type MeetingDeckRow,
} from "#core/shared/presentations/meeting-decks";
import { MAX_DECKS_PER_MEETING } from "#core/shared/presentations/slides";

const NOW = "2026-12-03T12:00:00Z";
const PAST = "2026-12-01T18:00:00Z";
const FUTURE = "2026-12-10T18:00:00Z";

describe("meetingDeckListProblem", () => {
  it("takes an ordered list of distinct ids, empty included, up to the limit", () => {
    expect(meetingDeckListProblem([])).toBeNull();
    expect(meetingDeckListProblem(["a", "b"])).toBeNull();
    expect(meetingDeckListProblem(Array.from({ length: MAX_DECKS_PER_MEETING }, (_, i) => `d${i}`))).toBeNull();
  });

  it("names what is wrong", () => {
    expect(meetingDeckListProblem(undefined)).toBe("not_a_list");
    expect(meetingDeckListProblem("a")).toBe("not_a_list");
    expect(meetingDeckListProblem(["a", 1])).toBe("bad_id");
    expect(meetingDeckListProblem(["  "])).toBe("bad_id");
    expect(meetingDeckListProblem(["a", "b", "a"])).toBe("repeated");
    expect(meetingDeckListProblem(Array.from({ length: MAX_DECKS_PER_MEETING + 1 }, (_, i) => `d${i}`))).toBe("too_many");
  });
});

describe("planMeetingDecks", () => {
  const current = [
    { id: "L1", deck: "a", sort: 1 },
    { id: "L2", deck: "b", sort: 2 },
    { id: "L3", deck: "c", sort: 3 },
  ];

  it("writes nothing when the order is unchanged", () => {
    expect(planMeetingDecks(current, ["a", "b", "c"])).toEqual({ create: [], update: [], remove: [] });
  });

  it("attaches, moves and detaches", () => {
    expect(planMeetingDecks(current, ["c", "d", "a"])).toEqual({
      create: [{ deck: "d", sort: 2 }],
      update: [
        { id: "L3", sort: 1 },
        { id: "L1", sort: 3 },
      ],
      remove: ["L2"],
    });
  });

  it("empties a meeting, and drops a second row of one deck", () => {
    expect(planMeetingDecks(current, [])).toEqual({ create: [], update: [], remove: ["L1", "L2", "L3"] });
    expect(planMeetingDecks([...current, { id: "L4", deck: "a", sort: 4 }], ["a", "b", "c"]).remove).toEqual(["L4"]);
  });

  it("fixes a missing sort", () => {
    expect(planMeetingDecks([{ id: "L1", deck: "a", sort: null }], ["a"]).update).toEqual([{ id: "L1", sort: 1 }]);
  });
});

describe("meetingDecksFor", () => {
  const row = (meetingId: string, deckId: string, sort: number, over: { deck?: Partial<MeetingDeckRow["deck"]>; meeting?: Partial<MeetingDeckRow["meeting"]> } = {}): MeetingDeckRow => ({
    meetingId,
    sort,
    deck: { id: deckId, title: `Deck ${deckId}`, status: "published", show_before_meeting: false, ...over.deck },
    meeting: { is_published: true, meeting_date: PAST, reaches: true, ...over.meeting },
  });
  const counts = new Map([["open", 4]]);
  const ids = (out: Record<string, Array<{ id: string }>>) => Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.map((d) => d.id)]));

  const rows = [
    row("past", "draft", 2, { deck: { status: "draft" } }),
    row("past", "open", 1),
    row("soon", "early", 1, { meeting: { meeting_date: FUTURE } }),
    row("soon", "earlyOn", 2, { deck: { show_before_meeting: true }, meeting: { meeting_date: FUTURE } }),
    row("undated", "early", 1, { meeting: { meeting_date: null } }),
    row("owners", "owned", 1, { meeting: { reaches: false } }),
    row("hidden", "secret", 1, { meeting: { is_published: false } }),
  ];

  it("a member gets a deck under a meeting only when that meeting opens it", () => {
    expect(ids(meetingDecksFor(rows, { works: false, isMember: true }, counts, NOW))).toEqual({ past: ["open"], soon: ["earlyOn"] });
  });

  it("a deck one meeting opens is not listed under another that does not", () => {
    const both = [row("past", "shared", 1), row("soon", "shared", 1, { meeting: { meeting_date: FUTURE } })];
    expect(ids(meetingDecksFor(both, { works: false, isMember: true }, counts, NOW))).toEqual({ past: ["shared"] });
  });

  it("whoever works meetings gets every deck, drafts included, in the meeting's order", () => {
    expect(ids(meetingDecksFor(rows, { works: true, isMember: false }, counts, NOW))).toEqual({
      past: ["open", "draft"],
      soon: ["early", "earlyOn"],
      undated: ["early"],
      owners: ["owned"],
      hidden: ["secret"],
    });
  });

  it("someone who is neither gets nothing", () => {
    expect(meetingDecksFor(rows, { works: false, isMember: false }, counts, NOW)).toEqual({});
  });

  it("carries title, status and slide count", () => {
    expect(meetingDecksFor([row("past", "open", 1)], { works: false, isMember: true }, counts, NOW)).toEqual({
      past: [{ id: "open", title: "Deck open", status: "published", slideCount: 4 }],
    });
  });
});

describe("meetingDecksOf", () => {
  it("reads the work page's junction rows in order, skipping rows without a deck", () => {
    expect(
      meetingDecksOf({
        presentations: [
          { id: "L2", sort: 2, hoa_presentations_id: { id: "b", title: "B", status: "draft" } },
          { id: "L1", sort: 1, hoa_presentations_id: { id: "a", title: "A", status: "published" } },
          { id: "L3", sort: 3, hoa_presentations_id: null },
        ],
      })
    ).toEqual([
      { id: "a", title: "A", status: "published" },
      { id: "b", title: "B", status: "draft" },
    ]);
    expect(meetingDecksOf(null)).toEqual([]);
    expect(meetingDecksOf({})).toEqual([]);
  });
});
