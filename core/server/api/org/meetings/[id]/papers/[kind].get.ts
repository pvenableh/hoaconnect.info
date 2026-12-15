/**
 * GET /api/org/meetings/[id]/papers/[kind]?orgId= — a meeting's agenda or
 * minutes (docs/plan-meeting-papers.md §8). kind: agenda | minutes.
 *
 * Whoever works meetings gets the working copy and the posted version, plus a
 * seed (the old text field as blocks) when no paper exists yet. Anyone else the
 * meeting reaches gets the POSTED blocks only: `paper` is null until something
 * is posted, and nothing says a draft exists. A meeting the caller may not see
 * is a 404 (requireVisibleMeeting), decided before the paper is read.
 *
 * Until the hoa_meeting_papers collection exists the read answers "no paper"
 * rather than an error (readPaper, lenient).
 */
import type { MeetingPaperMemberResponse, MeetingPaperWorkResponse } from "#core/shared/meetings/paper/api";
import { quorumOf } from "#core/shared/meetings/paper/quorum";
import { textToBlocks } from "#core/shared/meetings/paper/from-text";
import { mayApproveMinutes, meetingByIdSpec, readMeetingCaller, requireVisibleMeeting } from "#core/server/utils/meeting-audience";
import { paperForMember, paperForWork, paperKindParam, readPaper } from "#core/server/utils/meeting-papers";

export default defineEventHandler(async (event): Promise<MeetingPaperWorkResponse | MeetingPaperMemberResponse> => {
  const meetingId = String(getRouterParam(event, "id") || "");
  const orgId = String(getQuery(event).orgId || "");
  if (!meetingId || !orgId) throw createError({ statusCode: 400, statusMessage: "id and orgId are required" });
  const kind = paperKindParam(event);

  const { context, viewer, rows } = await readMeetingCaller(event, orgId, {
    meeting: meetingByIdSpec(orgId, meetingId, ["agenda", "minutes", "quorum"]),
  });
  const meeting = requireVisibleMeeting(rows.meeting?.[0], orgId, viewer);
  const row = await readPaper(orgId, meetingId, kind, true);

  const quorum = kind === "minutes" ? quorumOf(meeting.quorum) : null;
  // Minutes say whether this person may approve them. It is about the person, not the paper, so it says nothing about a draft.
  const approver = kind === "minutes" && mayApproveMinutes(context, viewer) ? { may_approve: true as const } : {};
  if (!viewer.works) {
    // A member reads the quorum only once the minutes are posted.
    const paper = paperForMember(row);
    return { kind, paper, ...(kind === "minutes" ? { quorum: paper ? quorum : null } : {}), ...approver };
  }
  return {
    kind,
    paper: row ? paperForWork(row) : null,
    ...(kind === "minutes" ? { quorum } : {}),
    ...approver,
    seed: row ? [] : textToBlocks(kind, meeting[kind]),
  };
});
