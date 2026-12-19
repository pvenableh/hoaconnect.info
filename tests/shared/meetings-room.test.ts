/**
 * The live room inside a meeting (plan-community-simple §2.1, package 2.5): who may start and join it, how a room
 * finds its meeting, the agenda as slides, a meeting's decision records, and the old Board Room redirect.
 */
import { describe, it, expect } from "vitest";
import {
  agendaBlocksOf,
  agendaSlides,
  mayRunMeetingRoom,
  meetingIdOfRoom,
  meetingRoomParams,
  recordsForMeeting,
  roomForMeeting,
  roomsWithoutMeeting,
} from "#core/shared/meetings/room";
import { boardroomTarget } from "#core/shared/nav/meetings-redirect";

describe("Start and Join: an admin or a seated board member", () => {
  it("is the session routes' pair, and nothing else", () => {
    expect(mayRunMeetingRoom({ admin: true, seat: false })).toBe(true);
    expect(mayRunMeetingRoom({ admin: false, seat: true })).toBe(true);
    expect(mayRunMeetingRoom({ admin: false, seat: false })).toBe(false);
    expect(mayRunMeetingRoom({})).toBe(false);
  });
  it("ties the room to the meeting by entity, no schema change", () => {
    expect(meetingRoomParams({ id: 42, title: " March board meeting " })).toEqual({
      title: "March board meeting",
      subject: "meetings",
      entityType: "meeting",
      entityId: "42",
    });
    expect(meetingRoomParams({ id: "m1", title: null }).title).toBe("Board meeting");
  });
});

describe("which meeting is live", () => {
  const rooms = [
    { id: "s1", status: "live", entityType: "meeting", entityId: "m1" },
    { id: "s2", status: "live", entityType: null, entityId: null },
    { id: "s3", status: "ended", entityType: "meeting", entityId: "m2" },
    { id: "s4", status: "live", entityType: "request", entityId: "m3" },
  ];
  it("matches a room to its meeting only, and never an ended one", () => {
    expect(roomForMeeting(rooms, "m1")?.id).toBe("s1");
    expect(roomForMeeting(rooms, "m2")).toBeNull();
    expect(roomForMeeting(rooms, "m3")).toBeNull();
    expect(roomForMeeting(rooms, null)).toBeNull();
  });
  it("lists the rooms that belong to no meeting on their own line", () => {
    expect(roomsWithoutMeeting(rooms).map((r) => r.id)).toEqual(["s2", "s4"]);
  });
  it("reads a room's meeting", () => {
    expect(meetingIdOfRoom(rooms[0])).toBe("m1");
    expect(meetingIdOfRoom(rooms[1])).toBeNull();
    expect(meetingIdOfRoom(null)).toBeNull();
  });
});

describe("the agenda as the room's slides (spec §7 point 5)", () => {
  const blocks: any[] = [
    { id: "1", type: "section", title: "Opening" },
    { id: "2", type: "item", text: "Call to order", children: [{ id: "2a", type: "item", text: "Roll call", children: [] }] },
    { id: "3", type: "paragraph", text: "A note" },
    { id: "4", type: "item", text: "  ", children: [] },
    { id: "5", type: "item", text: "Pool bids", children: [] },
  ];
  it("takes sections and top-level items, in order", () => {
    expect(agendaSlides(blocks)).toEqual(["Opening", "Call to order", "Pool bids"]);
    expect(agendaSlides(null)).toEqual([]);
  });
  it("reads what was posted, else the working copy, else the old text", () => {
    const one = [{ id: "x", type: "item", text: "Posted", children: [] }];
    const two = [{ id: "y", type: "item", text: "Draft", children: [] }];
    expect(agendaBlocksOf({ paper: { posted_blocks: one, blocks: two } })).toBe(one);
    expect(agendaBlocksOf({ paper: { posted_blocks: null, blocks: two } })).toBe(two);
    expect(agendaBlocksOf({ paper: { blocks: one } })).toBe(one);
    expect(agendaBlocksOf({ paper: null, seed: two })).toBe(two);
    expect(agendaBlocksOf(null)).toEqual([]);
  });
});

describe("a meeting's decision records (spec §7 point 7)", () => {
  it("are the ones made in that meeting's room", () => {
    const records = [
      { id: 1, entityType: "meeting", entityId: "m1" },
      { id: 2, entityType: null, entityId: null },
      { id: 3, entityType: "meeting", entityId: "m2" },
    ];
    expect(recordsForMeeting(records, "m1").map((r) => r.id)).toEqual([1]);
    expect(recordsForMeeting(records, null)).toEqual([]);
  });
});

describe("/admin/boardroom → Meetings, by role", () => {
  it("sends an admin to the admin hub with Plan with the assistant open", () => {
    expect(boardroomTarget("demo", true)).toEqual({ path: "/demo/admin/meetings", query: { plan: "1" } });
  });
  it("sends a seat to the member hub: /admin/meetings stays closed to seats", () => {
    expect(boardroomTarget("demo", false, { from: "today" })).toEqual({ path: "/demo/meetings", query: { from: "today", plan: "1" } });
  });
});
