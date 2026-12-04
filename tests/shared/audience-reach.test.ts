import { describe, expect, it } from "vitest";
import { audienceReaches, type AudienceWho } from "#core/shared/audience/reach";
import { meetingReaches, meetingVisibleTo, type MeetingViewer } from "#core/shared/meetings/audience";

const owner: AudienceWho = { residency: "owner", board: false };
const tenant: AudienceWho = { residency: "tenant", board: false };
const none: AudienceWho = { residency: "none", board: false };
const seat: AudienceWho = { residency: "none", board: true };
const ownerSeat: AudienceWho = { residency: "owner", board: true };

describe("audienceReaches (docs/spec-meeting-audience.md)", () => {
  const table: Array<[string | null | undefined, AudienceWho, boolean]> = [
    ["all", owner, true],
    ["all", tenant, true],
    ["all", none, true],
    ["all", seat, true],
    ["owners", owner, true],
    ["owners", tenant, false],
    ["owners", none, false],
    ["owners", seat, false],
    ["owners", ownerSeat, true],
    ["tenants", owner, false],
    ["tenants", tenant, true],
    ["tenants", none, false],
    ["tenants", seat, false],
    ["board_members", owner, false],
    ["board_members", tenant, false],
    ["board_members", none, false],
    ["board_members", seat, true],
  ];
  it.each(table)("%s reaches %o: %s", (audience, who, expected) => {
    expect(audienceReaches(audience, who)).toBe(expected);
  });

  it("treats null and undefined as all", () => {
    for (const who of [owner, tenant, none, seat]) {
      expect(audienceReaches(null, who)).toBe(true);
      expect(audienceReaches(undefined, who)).toBe(true);
    }
  });

  it("reaches no one with an unknown audience, including the notices' spelling", () => {
    for (const audience of ["board members", "Owners", "", "everyone"]) {
      for (const who of [owner, tenant, none, seat]) expect(audienceReaches(audience, who)).toBe(false);
    }
  });
});

describe("meetingVisibleTo", () => {
  const as = (who: AudienceWho, works = false, active = true): MeetingViewer => ({ ...who, works, active });
  const published = (target_audience: string | null) => ({ is_published: true, target_audience });

  it("a member sees a published meeting only when its audience reaches them", () => {
    expect(meetingVisibleTo(published("owners"), as(owner))).toBe(true);
    expect(meetingVisibleTo(published("owners"), as(tenant))).toBe(false);
    expect(meetingVisibleTo(published("tenants"), as(none))).toBe(false);
    expect(meetingVisibleTo(published(null), as(none))).toBe(true);
  });

  it("a board seat sees every published meeting, whatever its audience", () => {
    for (const a of ["owners", "tenants", "board_members", "all", "unknown"]) {
      expect(meetingVisibleTo(published(a), as(seat))).toBe(true);
      expect(meetingReaches(a, as(seat))).toBe(true);
    }
  });

  it("an unpublished meeting is absent for members and board seats", () => {
    expect(meetingVisibleTo({ is_published: false, target_audience: "all" }, as(owner))).toBe(false);
    expect(meetingVisibleTo({ is_published: null, target_audience: "all" }, as(seat))).toBe(false);
  });

  it("whoever works meetings sees every meeting, published or not", () => {
    expect(meetingVisibleTo({ is_published: false, target_audience: "owners" }, as(tenant, true))).toBe(true);
    expect(meetingVisibleTo(published("board_members"), as(none, true))).toBe(true);
  });

  it("a membership that is not active sees no meeting, whatever its audience; the work rule still sees every one", () => {
    for (const a of [null, "all", "owners", "tenants", "board_members"]) {
      expect(meetingVisibleTo(published(a), as(owner, false, false))).toBe(false);
      expect(meetingVisibleTo(published(a), as(seat, false, false))).toBe(false);
      expect(meetingReaches(a, as(seat, false, false))).toBe(false);
      // A pending admin works meetings, as today.
      expect(meetingVisibleTo(published(a), as(none, true, false))).toBe(true);
    }
  });
});
