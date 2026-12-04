/**
 * The poll live slide (docs/spec-meeting-presentations.md, "Live slides: the
 * poll kind"): what its read returns, who gets the counts, when the viewer
 * shows them and when it reads again.
 *
 * Built against polls as they are today. When polls grow into Decisions
 * (docs/spec-decisions.md) the options gain fields and results visibility
 * becomes the poll's own setting: `LivePollOption` takes the extra fields and
 * `livePollCountsSent` takes the setting, and the renderer follows both.
 *
 * Pure: no Directus, no H3, no DOM, no clock.
 */

/** Re-read every 10 s while it is worth it (`shouldRefreshLiveSlide`). */
export const LIVE_SLIDE_REFRESH_MS = 10_000;

export interface LivePollOption {
  id: string;
  label: string;
}

export interface LivePoll {
  id: string;
  title: string;
  status: "draft" | "open" | "closed";
  options: LivePollOption[];
  closes_at: string | null;
}

export interface LivePollOptionCount {
  optionId: string;
  label: string;
  count: number;
}

/** Counts only, never a voter. `results` is null when the caller is not shown them yet. */
export interface LivePollTally {
  results: LivePollOptionCount[] | null;
  votesCast: number;
}

export interface LivePollViewer {
  /** Works meetings: the counts come, the viewer holds them until revealed. */
  canWork: boolean;
  /** Has a ballot (a member). */
  canVote: boolean;
  /** Has voted on this poll. */
  voted: boolean;
}

/** GET /api/org/presentations/:id/live/:slideId for a poll slide. `poll` null: it no longer exists. */
export interface LivePollRead {
  kind: "poll";
  poll: LivePoll | null;
  tally: LivePollTally | null;
  viewer: LivePollViewer;
}

export const LIVE_POLL_GONE = "This poll is no longer available";

const STATUSES = ["draft", "open", "closed"] as const;

/** A poll row as the slide shows it. Options keep ballot order; a bad row reads as no options. */
export function livePollOf(row: { id: unknown; title?: unknown; status?: unknown; options?: unknown; closes_at?: unknown }): LivePoll {
  const status = (STATUSES as readonly unknown[]).includes(row.status) ? (row.status as LivePoll["status"]) : "draft";
  const options = (Array.isArray(row.options) ? row.options : []).map((o: any, i: number) => {
    const id = String(o?.id ?? i);
    return { id, label: String(o?.label ?? id) };
  });
  return {
    id: String(row.id),
    title: typeof row.title === "string" ? row.title : "",
    status,
    options,
    closes_at: typeof row.closes_at === "string" ? row.closes_at : null,
  };
}

/**
 * Whether the counts leave the server for this caller. Whoever works meetings
 * gets them (the viewer holds them until the presenter reveals). Anyone else
 * gets what the polls page shows them (PollCard's `showResults`): the result
 * of a closed poll, the running count once they have voted, and the running
 * count when they have no ballot.
 */
export function livePollCountsSent(viewer: LivePollViewer, status: LivePoll["status"]): boolean {
  if (viewer.canWork) return true;
  return status === "closed" || viewer.voted || !viewer.canVote;
}

/**
 * Whether the viewer shows the counts now. A closed poll shows its result at
 * once; for whoever works meetings an open poll waits for R or Reveal (viewer
 * state, never stored); for a member, whatever the server sent.
 */
export function livePollShowsCounts(read: Pick<LivePollRead, "poll" | "tally" | "viewer"> | null, revealed: boolean): boolean {
  if (!read?.poll || !read.tally?.results) return false;
  if (read.poll.status === "closed") return true;
  return read.viewer.canWork ? revealed : true;
}

/** Whether the presenter has anything to reveal: an open poll, read by someone who works meetings. */
export function livePollNeedsReveal(read: Pick<LivePollRead, "poll" | "viewer"> | null, revealed: boolean): boolean {
  return !!read?.poll && read.viewer.canWork && read.poll.status !== "closed" && !revealed;
}

/**
 * Whether the viewer reads the slide again on the next tick: only while it is
 * the active slide, the tab is visible and the poll is open. A closed, draft
 * or missing poll does not change under the room, so it is read once.
 */
export function shouldRefreshLiveSlide(s: { active: boolean; visible: boolean; status: LivePoll["status"] | null | undefined }): boolean {
  return s.active && s.visible && s.status === "open";
}

/** Each option's share of the votes cast, as a whole percent (as the polls page shows it). */
export function livePollPercent(count: number, votesCast: number): number {
  return votesCast > 0 ? Math.round((Math.max(0, count) / votesCast) * 100) : 0;
}
