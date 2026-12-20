/**
 * What the vote routes load and what they answer (docs/spec-decision-track.md,
 * slice 2): one batched read for the approval, the seats, the votes, the
 * caller's membership and the community's name; and one shape for the answer,
 * so every route says the same things the same way.
 */
import type { H3Event } from "h3";
import type { BatchSpec, ReadSpec } from "./directus-graphql";
import { approvalOut } from "./board-approvals";
import { loadApproval } from "./board-approval-reads";
import { currentSeats, namedVotes, seatsSpec, votesSpec, voteView } from "./board-approval-votes";
import { readPaper } from "./meeting-papers";
import { isOpenApproval } from "#core/shared/track/approval";
import type { ApprovalViewer } from "#core/shared/track/access";

/** Board and special meetings hold board votes; the owners' annual meeting and a committee do not. */
export const BOARD_MEETING_TYPES = ["board", "special"] as const;
export const OPEN_MEETING_STATUSES = ["scheduled", "in_progress"] as const;
export const MEETING_VOTE_FIELDS = ["id", "title", "type", "status", "meeting_date", "quorum", "organization"] as const;

export const meetingByIdSpec = (orgId: string, id: string): ReadSpec => ({
  collection: "hoa_meetings",
  filter: { id: { _eq: id }, organization: { _eq: orgId } },
  fields: [...MEETING_VOTE_FIELDS],
  limit: 1,
});

/** The meeting row if a board vote may be put on it, else the 404 or 409 that says why. */
export function votableMeeting(row: any, orgId: string) {
  if (!row || String(row.organization?.id ?? row.organization ?? orgId) !== orgId) throw createError({ statusCode: 404, statusMessage: "No such meeting in this community." });
  if (!(BOARD_MEETING_TYPES as readonly string[]).includes(row.type)) {
    throw createError({ statusCode: 409, statusMessage: "A board motion goes on a board meeting, not an annual owners' or a committee meeting.", data: { reason: "meeting_type" } });
  }
  if (!(OPEN_MEETING_STATUSES as readonly string[]).includes(row.status)) {
    throw createError({ statusCode: 409, statusMessage: "That meeting is over or canceled. Choose one that is coming up.", data: { reason: "meeting_over" } });
  }
  return row;
}

/** The caller, the approval and everything a vote needs, in one read. */
export async function loadVoteApproval(event: H3Event, orgId: string, extra: Record<string, BatchSpec> = {}) {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const session = await requireUserSession(event);
  const callerId = String((session.user as any)?.id ?? "");
  const loaded = await loadApproval(event, orgId, {
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["name"], limit: 1 },
    me: { collection: "hoa_members", filter: { organization: { _eq: orgId }, user: { _eq: callerId } }, fields: ["id", "first_name", "last_name"], limit: 1 },
    seats: seatsSpec(orgId),
    votes: votesSpec(orgId, id),
    ...extra,
  });
  return { ...loaded, seats: currentSeats(loaded.rows.seats), votes: namedVotes(loaded.rows.votes) };
}

/** A vote may be cast on this approval now: open, voted by the board, and (at a meeting) the meeting not over. */
export function isVotable(approval: { status: unknown; method: unknown; meeting?: { status: string | null } | null }): boolean {
  if (!isOpenApproval(approval.status)) return false;
  if (approval.method === "board_vote") return true;
  if (approval.method !== "meeting_vote") return false;
  const m = approval.meeting;
  return !!m && (OPEN_MEETING_STATUSES as readonly string[]).includes(String(m.status));
}

/** Whether the meeting's minutes are posted: the room links to them from the approval once they are. */
export async function minutesLink(orgId: string, out: { status: string; meeting: { id: string } | null }): Promise<{ meetingId: string; posted: boolean; status: string | null } | null> {
  if (!out.meeting || out.status === "pending") return null;
  const paper = await readPaper(orgId, out.meeting.id, "minutes", true);
  const posted = !!paper && paper.posted_blocks != null && (paper.status === "posted" || paper.status === "approved");
  return { meetingId: out.meeting.id, posted, status: posted ? String(paper!.status) : null };
}

/** The approval, its named votes and what the caller may do, as every vote route answers. */
export function approvalAnswer(
  row: any,
  ctx: { seats: ReturnType<typeof currentSeats>; votes: ReturnType<typeof namedVotes>; userId: string; viewer: ApprovalViewer },
  minutes: Awaited<ReturnType<typeof minutesLink>> = null
) {
  const approval = approvalOut(row)!;
  const view = voteView(approval, ctx.seats, ctx.votes, ctx.userId);
  const votable = isVotable(approval);
  return {
    approval,
    ...view,
    minutes,
    can: {
      decide: ctx.viewer.decides,
      runMeeting: ctx.viewer.decides || ctx.viewer.meetings,
      vote: view.isSeat && votable,
      voting: votable,
    },
  };
}
