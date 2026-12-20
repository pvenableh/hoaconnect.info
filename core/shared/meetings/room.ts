/**
 * The live room inside a meeting (docs/plan-community-simple.md §2.1, spec-community-simple §2, §7 points 2, 5, 7).
 *
 * A room is a `hoa_director_sessions` row. One opened from a meeting carries `entityType: "meeting"` and the
 * meeting's id, so the meetings list can say which meeting is live without a schema change. Pure, so the gate
 * and the matching are tested without a page.
 */
import type { PaperBlock } from "./paper/blocks";

/** The part of a room these helpers read. */
export interface RoomLike {
  id: string | number;
  status?: string | null;
  entityType?: string | null;
  entityId?: string | number | null;
}

/** The part of a decision record these helpers read. */
export interface RecordLike {
  entityType?: string | null;
  entityId?: string | number | null;
}

export const MEETING_ENTITY = "meeting";

/**
 * Who may start and join a meeting's room: an admin or a seated board member. The same pair the session routes
 * check (`checkAdminAccess` or `isCallerActiveBoardMember`); the assistant is not needed. A manager who is
 * neither runs the meeting's papers but not its room.
 */
export function mayRunMeetingRoom(who: { admin?: boolean | null; seat?: boolean | null }): boolean {
  return !!(who.admin || who.seat);
}

/** The session body that ties a room to one meeting. */
export function meetingRoomParams(meeting: { id: string | number; title?: string | null }) {
  return {
    title: meeting.title?.trim() || "Board meeting",
    subject: "meetings",
    entityType: MEETING_ENTITY,
    entityId: String(meeting.id),
  };
}

const isMeetingRoom = (s: RoomLike) => s.entityType === MEETING_ENTITY && s.entityId != null && s.entityId !== "";

/** The live room open for this meeting, if any. */
export function roomForMeeting<T extends RoomLike>(rooms: readonly T[], meetingId: string | number | null | undefined): T | null {
  if (meetingId == null) return null;
  return rooms.find((s) => s.status !== "ended" && isMeetingRoom(s) && String(s.entityId) === String(meetingId)) ?? null;
}

/** Live rooms that belong to no meeting: convened from "Plan with the assistant", or before rooms lived in meetings. */
export function roomsWithoutMeeting<T extends RoomLike>(rooms: readonly T[]): T[] {
  return rooms.filter((s) => s.status !== "ended" && !isMeetingRoom(s));
}

/** The meeting a room belongs to, or null for a whole-association room. */
export function meetingIdOfRoom(s: RoomLike | null | undefined): string | null {
  return s && isMeetingRoom(s) ? String(s.entityId) : null;
}

/** A meeting's decision records (`hoa_director_minutes`), listed beside its minutes; never merged with them (§7 point 7). */
export function recordsForMeeting<T extends RecordLike>(records: readonly T[], meetingId: string | number | null | undefined): T[] {
  if (meetingId == null) return [];
  return records.filter((r) => r.entityType === MEETING_ENTITY && String(r.entityId) === String(meetingId));
}

/**
 * The meeting's agenda as the room's slides, when no plan is on the table (§7 point 5). Sections and top-level
 * items, in order; sub-items stay with their item. A paragraph or callout is not an agenda line.
 */
export function agendaSlides(blocks: readonly PaperBlock[] | null | undefined): string[] {
  return roomSlides(blocks).points;
}

/** A board motion on the meeting, as the motions route lists it. */
export interface RoomMotionLike {
  approval: { id: string; motion: string; method: string };
}

/**
 * The room's slides from the agenda, each with the board approval it is the motion for (null for any other
 * line), so presenting a motion's slide puts the motion on everyone's screen (docs/spec-decision-track.md,
 * slice 2, "In the meeting"). A meeting vote on this meeting whose item is not on the agenda as shown (added
 * after the agenda was posted) follows at the end, so it can still be put on screen.
 */
export function roomSlides(
  blocks: readonly PaperBlock[] | null | undefined,
  motions: readonly RoomMotionLike[] = []
): { points: string[]; approvals: Array<string | null> } {
  const points: string[] = [];
  const approvals: Array<string | null> = [];
  for (const b of blocks ?? []) {
    const text = b.type === "section" ? b.title : b.type === "item" ? b.text : "";
    const t = String(text ?? "").trim();
    if (!t) continue;
    points.push(t);
    approvals.push(b.type === "item" && b.approval ? b.approval : null);
  }
  for (const m of motions) {
    if (m.approval.method !== "meeting_vote" || approvals.includes(m.approval.id)) continue;
    const t = m.approval.motion.replace(/\s+/g, " ").trim();
    if (!t) continue;
    points.push(t);
    approvals.push(m.approval.id);
  }
  return { points, approvals };
}

/** The agenda blocks to show from a papers-route answer: what was posted, else the working copy, else the old text as blocks. */
export function agendaBlocksOf(res: any): PaperBlock[] {
  const p = res?.paper;
  if (p) {
    if (Array.isArray(p.posted_blocks) && p.posted_blocks.length) return p.posted_blocks;
    if (Array.isArray(p.blocks) && p.blocks.length) return p.blocks;
  }
  return Array.isArray(res?.seed) ? res.seed : [];
}
