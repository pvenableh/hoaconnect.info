/**
 * The next meeting on Today (docs/plan-community-simple.md §2.1, package 3.2): for board members (seats), admins
 * and managers. Owners and tenants have their own RSVP card in the stack and get no card here. Pure, so who sees
 * the card, where its agenda link goes and who gets Join are tested without a page.
 */
import { mayRunMeetingRoom } from "../meetings/room";
import { nextMeeting, type MeetingLike } from "../meetings/reminder";
import type { HomeRole } from "./roles";

/** Does this person's home carry the next-meeting card? An admin, a manager or a seated board member. */
export function showsNextMeeting(roles: readonly HomeRole[]): boolean {
  return roles.some((r) => r === "admin" || r === "manager" || r === "board");
}

/** Join (and Start) are the session routes' own pair: an admin or a seat. A manager who is neither sees date and agenda only. */
export function mayJoinFromToday(roles: readonly HomeRole[]): boolean {
  return mayRunMeetingRoom({ admin: roles.includes("admin"), seat: roles.includes("board") });
}

/**
 * Where "Agenda" goes, org-relative: the agenda editor for an admin, or for a manager who works Meetings; the
 * Meetings page for a seat (who reads it there).
 */
export function agendaRoute(meetingId: string | number, who: { admin: boolean; managerWorksMeetings: boolean }): string {
  if (who.admin) return `/admin/meetings/${meetingId}/agenda`;
  if (who.managerWorksMeetings) return `/manage/meetings/${meetingId}/agenda`;
  return "/meetings";
}

/** Where Join opens the room: the Meetings page the viewer works from, with `?live=` (the room's own URL). */
export function joinRoute(sessionId: string | number, admin: boolean): string {
  return `${admin ? "/admin/meetings" : "/meetings"}?live=${encodeURIComponent(String(sessionId))}`;
}

/** The meeting the card shows, from the published meetings that reach this person; nothing when none is coming up. */
export function nextMeetingForToday<M extends MeetingLike>(roles: readonly HomeRole[], meetings: readonly M[], now: Date): M | null {
  return showsNextMeeting(roles) ? nextMeeting(meetings, now) : null;
}
