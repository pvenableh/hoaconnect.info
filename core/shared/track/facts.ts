/**
 * What ONE viewer may know of a track (docs/spec-decision-track.md, "Slice 3"),
 * from raw rows read with the app's token. The only place a row becomes a
 * track fact, so the visibility rules live here:
 *
 *   idea      hidden: whoever runs ideas and its author
 *   decision  the decision's own view (a draft is for whoever runs them; an
 *             audience that does not reach a member hides it)
 *   approval  only with its decision (or, with none, its idea) visible: the
 *             status and what the one-line sentence needs, never a vote or a
 *             seat. Its meeting only when that meeting reaches the caller
 *             (`meetingVisibleTo`): an unpublished or board-only meeting is
 *             absent, as the meetings pages have it
 *   project   shown to members, or a caller who sees every project
 *
 * Pure: no Directus, no H3, no clock.
 */
import { refId } from "../ideas/records";
import { meetingVisibleTo, type MeetingViewer } from "../meetings/audience";
import { statusOfApproval } from "./approval";
import { trackOf, type TrackApproval, type TrackDecision, type TrackFacts, type TrackIdea, type TrackProject, type Withheld } from "./stage";

export interface TrackViewer {
  /** Whoever runs ideas (admin, board seat, `feedback`): sees hidden ones. */
  readonly runs: boolean;
  readonly userId: string | null;
  /** Sees a project that is not `member_visible`. */
  readonly seesProjects: boolean;
  /** Who they are to meetings (`meetingViewerOf`). Without it no meeting is named. */
  readonly meetings?: MeetingViewer | null;
}

/** The decision as read: its raw row, and `decisionView`'s answer for this caller (null: not theirs to see). */
export interface TrackDecisionIn {
  readonly row: { readonly id?: unknown; readonly status?: string | null } | null | undefined;
  readonly view: {
    readonly id: string;
    readonly title: string;
    readonly status: string | null;
    readonly closes_at: string | null;
    readonly shared_at?: string | null;
    readonly kind?: string | null;
    readonly target_audience?: string | null;
    readonly results: {
      readonly turnout: { readonly sentence: string };
      readonly outcome: { readonly outcome: string; readonly sentence: string } | null;
    };
  } | null;
}

export interface TrackRowsIn {
  /** The idea's row: `TRACK_IDEA_FIELDS`. */
  readonly idea?: any;
  readonly decision?: TrackDecisionIn | null;
  /** Board approval rows of this track, newest first: `TRACK_APPROVAL_FIELDS`. */
  readonly approvals?: readonly any[];
  /** The project, when the page is one; else it comes from the approval or the idea. */
  readonly project?: any;
}

/** The approval that speaks for the track: the one that started a project, else the newest. */
export function approvalFor(rows: readonly any[] | undefined): any | null {
  const all = rows ?? [];
  return all.find((r) => refId(r?.project)) ?? all[0] ?? null;
}

function ideaFact(row: any, viewer: TrackViewer): TrackIdea | Withheld | null {
  if (!row?.id) return null;
  const mine = !!viewer.userId && refId(row.user_created) === viewer.userId;
  if (row.is_hidden === true && !viewer.runs && !mine) return { withheld: true };
  return { id: String(row.id), title: String(row.title ?? ""), status: String(row.status ?? "submitted"), dateCreated: row.date_created ?? null };
}

function decisionFact(input: TrackDecisionIn | null | undefined, viewer: TrackViewer): TrackDecision | Withheld | null {
  if (!input?.row) return null;
  const v = input.view;
  if (!v) {
    const status = input.row.status ?? "draft";
    // A draft nobody has shown them does not exist yet.
    return status === "draft" && !viewer.runs ? null : { withheld: true, status };
  }
  return {
    id: v.id,
    title: v.title,
    status: v.status ?? "draft",
    ...(v.status === "draft" && v.shared_at ? { shared: true } : {}),
    closesAt: v.closes_at,
    ...(v.kind === "ballot" || v.kind === "poll" ? { kind: v.kind } : {}),
    audience: v.target_audience ?? null,
    turnout: v.status === "draft" ? null : v.results.turnout.sentence,
    outcome: v.results.outcome ? { outcome: v.results.outcome.outcome, sentence: v.results.outcome.sentence } : null,
  };
}

function approvalFact(row: any, viewer: TrackViewer): TrackApproval {
  const by = row.decided_by && typeof row.decided_by === "object" ? row.decided_by : null;
  const read = row.meeting && typeof row.meeting === "object" ? row.meeting : null;
  // A meeting the caller may not see is not named: not its title, not its date.
  const meeting = read && viewer.meetings && meetingVisibleTo(read, viewer.meetings) ? read : null;
  // The ids are for whoever runs: the pipeline's hand-off and the minutes link.
  const runs = viewer.runs && !!row.id;
  return {
    ...(runs ? { id: String(row.id) } : {}),
    status: statusOfApproval(row.status),
    method: String(row.method ?? "sign_off"),
    yes: Number(row.yes ?? 0),
    no: Number(row.no ?? 0),
    decidedAt: row.decided_at ?? null,
    decidedByName: by ? `${by.first_name ?? ""} ${by.last_name ?? ""}`.trim() || null : null,
    meeting: meeting
      ? { ...(viewer.runs && meeting.id ? { id: String(meeting.id) } : {}), title: String(meeting.title ?? ""), date: meeting.meeting_date ?? null }
      : null,
  };
}

function projectFact(row: any, viewer: TrackViewer): TrackProject | Withheld | null {
  if (!row || typeof row !== "object" || !row.id) return null;
  if (!viewer.seesProjects && row.member_visible !== true) {
    return { withheld: true, finished: row.status === "completed" || row.status === "archived" };
  }
  return { id: String(row.id), title: String(row.title ?? ""), status: row.status ?? null };
}

export function trackFacts(rows: TrackRowsIn, viewer: TrackViewer): TrackFacts {
  const approvalRow = approvalFor(rows.approvals);
  const idea = ideaFact(rows.idea, viewer);
  const decision = decisionFact(rows.decision, viewer);

  // The approval is as visible as what it approves. A decision it names that
  // the caller cannot see (or that was not read) keeps the sentence back.
  let approval: TrackApproval | Withheld | null = null;
  if (approvalRow) {
    const hidden = refId(approvalRow.decision)
      ? !decision || "withheld" in decision
      : !!idea && "withheld" in idea;
    approval = hidden ? { withheld: true } : approvalFact(approvalRow, viewer);
  }

  const project = projectFact(rows.project ?? (approvalRow?.project || rows.idea?.project), viewer);
  return { idea, decision, approval, project };
}

export interface OpenTracksIn {
  /** The community's ideas: `TRACK_IDEA_FIELDS`. */
  readonly ideas: readonly any[];
  /** Every decision with this caller's view of it. */
  readonly decisions: readonly TrackDecisionIn[];
  /** Every board approval, newest first: `TRACK_APPROVAL_FIELDS`. */
  readonly approvals: readonly any[];
}

const startedAt = (row: any): string => String(row?.date_created ?? "");

/**
 * Every track of a community that is not finished and has something this
 * caller may open ("Where things stand"), the latest started first. A track is
 * an idea with whatever follows it, or a decision no idea led to.
 */
export function openTracks(input: OpenTracksIn, viewer: TrackViewer): TrackFacts[] {
  const decisions = new Map(input.decisions.map((d) => [String(d.row?.id), d]));
  const led = new Set<string>();
  const found: { at: string; facts: TrackFacts }[] = [];

  for (const idea of input.ideas) {
    const pollId = refId(idea.decision);
    if (pollId) led.add(pollId);
    const approvals = input.approvals.filter((a) => {
      const of = refId(a.idea);
      return of ? of === String(idea.id) : !!pollId && refId(a.decision) === pollId;
    });
    const facts = trackFacts({ idea, decision: pollId ? decisions.get(pollId) : null, approvals }, viewer);
    found.push({ at: startedAt(idea), facts });
  }
  for (const [pollId, decision] of decisions) {
    if (led.has(pollId)) continue;
    const approvals = input.approvals.filter((a) => refId(a.decision) === pollId);
    found.push({ at: startedAt(decision.row), facts: trackFacts({ decision, approvals }, viewer) });
  }

  return found
    .filter(({ facts }) => {
      const track = trackOf(facts);
      return !track.finished && !!track.furthest;
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(({ facts }) => facts);
}
