import { describe, it, expect } from "vitest";
import { meetingAudienceDefaultOf, meetingsToReaudience, newMeetingAudience } from "#core/shared/meetings/default-audience";

describe("the community's default audience for board meetings", () => {
  it("unset, malformed or unknown reads as owners", () => {
    for (const m of [null, undefined, "x", {}, { meeting_audience_default: true }, { meeting_audience_default: "public" }]) expect(meetingAudienceDefaultOf(m)).toBe("owners");
    expect(meetingAudienceDefaultOf({ meeting_audience_default: "all" })).toBe("all");
  });

  it("only board meetings, or ones with no type, take it", () => {
    const m = { meeting_audience_default: "owners" };
    expect(newMeetingAudience("board", m)).toBe("owners");
    expect(newMeetingAudience(null, m)).toBe("owners");
    for (const t of ["annual", "special", "committee"]) expect(newMeetingAudience(t, m)).toBe("all");
  });

  it("applying it skips other types, meetings already there, and ones narrowed to tenants or the board", () => {
    const rows = [
      { id: 1, type: "board", target_audience: "all" },
      { id: 2, type: "board", target_audience: null },
      { id: 3, type: "board", target_audience: "owners" },
      { id: 4, type: "board", target_audience: "tenants" },
      { id: 5, type: "board", target_audience: "board_members" },
      { id: 6, type: "annual", target_audience: "all" },
    ];
    expect(meetingsToReaudience(rows, "owners").map((r) => r.id)).toEqual([1, 2]);
    expect(meetingsToReaudience(rows, "all").map((r) => r.id)).toEqual([3]);
  });
});
