/**
 * Who may see a meeting (docs/spec-meeting-audience.md). A meeting that does
 * not reach the caller is absent, as an unpublished one is: not listed, and a
 * 404 by id.
 *
 *   whoever works meetings   every meeting, published or not (the work rule)
 *   a board seat             every published meeting, whatever its audience
 *   an active member         a published meeting whose audience reaches them
 *                            (`audienceReaches`)
 *   anyone else              nothing: a pending membership sees no meeting,
 *                            its files, comments or decks (decided 2026-12-03)
 *
 * Pure: the server assembles the viewer from the caller's role context.
 */
import { audienceReaches, type AudienceResidency } from "#core/shared/audience/reach";

export interface MeetingViewer {
  /** Works the `meetings` area: admin, a manager with the grant, a helper or committee holding it. */
  readonly works: boolean;
  /** Holds an ACTIVE membership in this community; pending is not. */
  readonly active: boolean;
  readonly residency: AudienceResidency;
  /** Holds a current board seat in this community. */
  readonly board: boolean;
}

export interface MeetingAudienceState {
  readonly is_published?: boolean | null;
  readonly target_audience?: string | null;
}

/**
 * Does the meeting's audience reach the viewer? Publication aside: the work
 * rule and an active board seat see every audience; no audience reaches a
 * membership that is not active.
 */
export function meetingReaches(audience: string | null | undefined, viewer: MeetingViewer): boolean {
  if (viewer.works) return true;
  if (viewer.active !== true) return false;
  return viewer.board || audienceReaches(audience, viewer);
}

/** May the viewer see this meeting at all? */
export function meetingVisibleTo(meeting: MeetingAudienceState, viewer: MeetingViewer): boolean {
  if (viewer.works) return true;
  return meeting.is_published === true && meetingReaches(meeting.target_audience, viewer);
}
