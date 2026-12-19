/** Who sees the next meeting on Today, where its agenda goes, and who gets Join (package 3.2). */
import { describe, it, expect } from "vitest";
import { agendaRoute, joinRoute, mayJoinFromToday, nextMeetingForToday, showsNextMeeting } from "#core/shared/home/next-meeting";

const now = new Date("2026-12-18T12:00:00Z");
const meetings = [
  { id: "past", meeting_date: "2026-12-01T18:00:00Z", status: "completed" },
  { id: "later", meeting_date: "2027-02-01T18:00:00Z", status: "scheduled" },
  { id: "soon", meeting_date: "2026-12-30T18:00:00Z", status: "scheduled" },
];

describe("the next meeting on Today", () => {
  it("shows to an admin, a manager and a seat; not to an owner or tenant", () => {
    expect(showsNextMeeting(["admin"])).toBe(true);
    expect(showsNextMeeting(["manager"])).toBe(true);
    expect(showsNextMeeting(["board", "owner"])).toBe(true);
    expect(showsNextMeeting(["owner"])).toBe(false);
    expect(showsNextMeeting(["tenant"])).toBe(false);
    expect(showsNextMeeting(["team", "owner"])).toBe(false);
  });

  it("picks the soonest meeting still ahead, and nothing when none is coming", () => {
    expect(nextMeetingForToday(["manager"], meetings, now)?.id).toBe("soon");
    expect(nextMeetingForToday(["owner"], meetings, now)).toBeNull();
    expect(nextMeetingForToday(["admin"], [meetings[0]!], now)).toBeNull();
    expect(nextMeetingForToday(["admin"], [], now)).toBeNull();
  });

  it("offers Join to an admin or a seat only; a manager who is neither sees date and agenda", () => {
    expect(mayJoinFromToday(["admin"])).toBe(true);
    expect(mayJoinFromToday(["board"])).toBe(true);
    expect(mayJoinFromToday(["manager"])).toBe(false);
    expect(mayJoinFromToday(["manager", "board"])).toBe(true);
    expect(mayJoinFromToday(["owner"])).toBe(false);
  });

  it("sends the agenda link to a page the viewer may open", () => {
    expect(agendaRoute("m1", { admin: true, managerWorksMeetings: false })).toBe("/admin/meetings/m1/agenda");
    expect(agendaRoute("m1", { admin: false, managerWorksMeetings: true })).toBe("/manage/meetings/m1/agenda");
    expect(agendaRoute("m1", { admin: false, managerWorksMeetings: false })).toBe("/meetings");
  });

  it("opens the room on the Meetings page the viewer works from", () => {
    expect(joinRoute("s1", true)).toBe("/admin/meetings?live=s1");
    expect(joinRoute("s1", false)).toBe("/meetings?live=s1");
  });
});
