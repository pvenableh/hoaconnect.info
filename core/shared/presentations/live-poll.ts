/**
 * The poll live slide (docs/spec-meeting-presentations.md, "Live slides: the
 * poll kind"): what its read returns, who gets the counts, when the viewer
 * shows them and when it reads again.
 *
 * Polls have grown into Decisions (docs/spec-decisions.md): the slide shows a
 * poll or a ballot with its rich options (summary, tags, cost, first image),
 * counted by the shared decision result (`decisionResult`, view.ts), and
 * follows the decision's results visibility: a ballot, or a poll whose
 * results show after close, sends options and turnout only until it closes,
 * and Reveal has nothing more to show.
 *
 * Pure: no Directus, no H3, no DOM, no clock.
 */

/** Re-read every 10 s while it is worth it (`shouldRefreshLiveSlide`). */
export const LIVE_SLIDE_REFRESH_MS = 10_000;

export interface LivePollOption {
  /** The option key, as votes carry it. */
  id: string;
  label: string;
  summary: string | null;
  tags: string[];
  cost: number | null;
  cost_note: string | null;
  /** The first image, through the asset proxy; null without one. */
  image: string | null;
}

export type LivePollVisibility = "after_vote" | "after_close";

export interface LivePoll {
  id: string;
  kind: "poll" | "ballot";
  title: string;
  status: "draft" | "open" | "closed";
  /** A ballot is always after_close. */
  results_visibility: LivePollVisibility;
  options: LivePollOption[];
  closes_at: string | null;
}

export interface LivePollOptionCount {
  optionId: string;
  label: string;
  /** People (poll) or units (ballot) who chose it. */
  count: number;
  /** Its weight: the count, unless the ballot is weighted by percentage. */
  weight: number;
}

/** Counts only, never a voter. `results` is null when the caller is not shown them yet. */
export interface LivePollTally {
  results: LivePollOptionCount[] | null;
  /** Votes cast (a poll) or units that voted (a ballot). */
  votesCast: number;
  /** The weight that voted; shares are of this. */
  weightVoted: number;
  /** "17 of 28 units have voted", "12 people have voted": always sent. */
  turnout: string;
  weighting: "unit" | "percentage" | null;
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

/**
 * A decision as the slide shows it. Options keep ballot order: the decision's
 * option rows as `optionsOf` gives them, else the JSON list a poll made before
 * them carries. A bad row reads as a draft with no options.
 */
export function livePollOf(
  row: { id: unknown; kind?: unknown; title?: unknown; status?: unknown; results_visibility?: unknown; options?: unknown; closes_at?: unknown },
  options?: ReadonlyArray<{
    key: string;
    label: string;
    summary?: string | null;
    tags?: readonly string[];
    cost?: number | null;
    cost_note?: string | null;
    images?: ReadonlyArray<{ url: string }>;
  }>
): LivePoll {
  const status = (STATUSES as readonly unknown[]).includes(row.status) ? (row.status as LivePoll["status"]) : "draft";
  const kind = row.kind === "ballot" ? "ballot" : "poll";
  const rich = options?.length
    ? options.map((o) => ({
        id: o.key,
        label: o.label,
        summary: o.summary ?? null,
        tags: [...(o.tags ?? [])],
        cost: o.cost ?? null,
        cost_note: o.cost_note ?? null,
        image: o.images?.[0]?.url ?? null,
      }))
    : (Array.isArray(row.options) ? row.options : []).map((o: any, i: number) => {
        const id = String(o?.id ?? i);
        return { id, label: String(o?.label ?? id), summary: null, tags: [], cost: null, cost_note: null, image: null };
      });
  return {
    id: String(row.id),
    kind,
    title: typeof row.title === "string" ? row.title : "",
    status,
    results_visibility: kind === "ballot" || row.results_visibility === "after_close" ? "after_close" : "after_vote",
    options: rich,
    closes_at: typeof row.closes_at === "string" ? row.closes_at : null,
  };
}

/**
 * Whether the counts leave the server for this caller. A closed decision's
 * result goes to everyone who reads the slide. Before that, a ballot or an
 * `after_close` poll sends nobody counts, presenter included: turnout only
 * (docs/spec-decisions.md, "Results visibility"). An `after_vote` poll goes
 * to whoever works meetings (the viewer holds them until the presenter
 * reveals), and to anyone else as the polls page showed them: once they have
 * voted, and when they have no vote to cast.
 */
export function livePollCountsSent(viewer: LivePollViewer, status: LivePoll["status"], visibility: LivePollVisibility = "after_vote"): boolean {
  if (status === "closed") return true;
  if (visibility === "after_close") return false;
  if (viewer.canWork) return true;
  return viewer.voted || !viewer.canVote;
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

/**
 * Whether the presenter has anything to reveal: an open `after_vote` poll,
 * read by someone who works meetings. A ballot shows turnout until it closes,
 * so there is nothing to reveal.
 */
export function livePollNeedsReveal(read: Pick<LivePollRead, "poll" | "viewer"> | null, revealed: boolean): boolean {
  return !!read?.poll && read.viewer.canWork && read.poll.status !== "closed" && read.poll.results_visibility !== "after_close" && !revealed;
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

/** An option's share: of the weight that voted on a percentage-weighted ballot, else of the votes cast. */
export function livePollShare(result: Pick<LivePollOptionCount, "count" | "weight"> | undefined, tally: Pick<LivePollTally, "votesCast" | "weightVoted" | "weighting"> | null | undefined): number {
  if (!result || !tally) return 0;
  return tally.weighting === "percentage" ? livePollPercent(result.weight, tally.weightVoted) : livePollPercent(result.count, tally.votesCast);
}
