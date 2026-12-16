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
 * Minutes also say who signed them (`signature`, only while it stands for exactly what they print now: it is checked
 * by hash on every read, never trusted from the row) and, to someone who may approve approved unsigned minutes,
 * whether they may sign (`may_sign` and `sign_seen`, or `sign_plan_message` when the plan does not include it).
 *
 * Until the hoa_meeting_papers collection exists the read answers "no paper"
 * rather than an error (readPaper, lenient).
 */
import type { MeetingPaperMemberResponse, MeetingPaperWorkResponse } from "#core/shared/meetings/paper/api";
import { quorumOf } from "#core/shared/meetings/paper/quorum";
import { textToBlocks } from "#core/shared/meetings/paper/from-text";
import { mayApproveMinutes, meetingByIdSpec, readMeetingCaller, requireVisibleMeeting } from "#core/server/utils/meeting-audience";
import { PAPER_PDF_MEETING_FIELDS, paperOrgSpec } from "#core/server/utils/meeting-paper-file";
import { signingOf } from "#core/server/utils/minutes-signature";
import { paperForMember, paperForWork, paperKindParam, readPaper } from "#core/server/utils/meeting-papers";

export default defineEventHandler(async (event): Promise<MeetingPaperWorkResponse | MeetingPaperMemberResponse> => {
  const meetingId = String(getRouterParam(event, "id") || "");
  const orgId = String(getQuery(event).orgId || "");
  if (!meetingId || !orgId) throw createError({ statusCode: 400, statusMessage: "id and orgId are required" });
  const kind = paperKindParam(event);

  const { context, viewer, rows } = await readMeetingCaller(event, orgId, {
    meeting: meetingByIdSpec(orgId, meetingId, kind === "minutes" ? ["agenda", "minutes", ...PAPER_PDF_MEETING_FIELDS] : ["agenda", "minutes", "quorum"]),
    // Signed minutes are checked against what they print now, so the community's name and zone are read too.
    ...(kind === "minutes" ? { org: paperOrgSpec(orgId) } : {}),
  } as { meeting: ReturnType<typeof meetingByIdSpec>; org: ReturnType<typeof paperOrgSpec> });
  const meeting = requireVisibleMeeting(rows.meeting?.[0], orgId, viewer);
  const row = await readPaper(orgId, meetingId, kind, true);

  const quorum = kind === "minutes" ? quorumOf(meeting.quorum) : null;
  // Minutes say whether this person may approve them. It is about the person, not the paper, so it says nothing about a draft.
  const approver = kind === "minutes" && mayApproveMinutes(context, viewer) ? { may_approve: true as const } : {};
  const signing = kind === "minutes" ? await signingOf(orgId, row, meeting, rows.org?.[0], approver.may_approve === true) : {};
  if (!viewer.works) {
    // A member reads the quorum only once the minutes are posted.
    const paper = paperForMember(row);
    return { kind, paper, ...(kind === "minutes" ? { quorum: paper ? quorum : null } : {}), ...approver, ...(paper ? signing : {}) };
  }
  return {
    kind,
    paper: row ? paperForWork(row) : null,
    ...(kind === "minutes" ? { quorum } : {}),
    ...approver,
    ...signing,
    seed: row ? [] : textToBlocks(kind, meeting[kind]),
  };
});
