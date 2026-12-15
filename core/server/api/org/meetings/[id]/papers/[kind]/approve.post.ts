/**
 * POST /api/org/meetings/[id]/papers/minutes/approve — { orgId, date?, atMeeting? }:
 * mark the posted minutes approved (docs/plan-meeting-papers.md §4, §11.4).
 *
 * Writing and posting are the meetings grant's; approving is an admin's or a
 * board seat's alone. Only minutes are approved, only once posted. `date` is
 * the day they were approved (YYYY-MM-DD, default today in UTC) and `atMeeting`
 * optionally the meeting that approved them, which must be this community's.
 */
import * as sdk from "@directus/sdk";
import { z } from "zod";
import { meetingByIdSpec, readMeetingCaller, requireVisibleMeeting } from "#core/server/utils/meeting-audience";
import { PAPER_FIELDS, PAPERS, paperForWork, paperKindParam, readPaper } from "#core/server/utils/meeting-papers";

const body = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-14.").optional(),
  atMeeting: z.string().min(1).max(64).nullable().optional(),
});

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = String(raw?.orgId || "");
  const meetingId = String(getRouterParam(event, "id") || "");
  if (!orgId || !meetingId) throw createError({ statusCode: 400, message: "id and orgId are required" });
  if (paperKindParam(event) !== "minutes") throw createError({ statusCode: 400, message: "Only minutes are approved." });
  const parsed = body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the request." });
  const { date, atMeeting } = parsed.data;

  const { context, viewer, rows } = await readMeetingCaller(event, orgId, {
    meeting: meetingByIdSpec(orgId, meetingId),
    ...(atMeeting ? { approver: meetingByIdSpec(orgId, atMeeting) } : {}),
  } as { meeting: ReturnType<typeof meetingByIdSpec>; approver: ReturnType<typeof meetingByIdSpec> });
  if (!(context.hats?.admin === true || (viewer.active && viewer.board))) {
    throw createError({ statusCode: 403, message: "Only an admin or a board member can approve minutes." });
  }
  requireVisibleMeeting(rows.meeting?.[0], orgId, viewer);
  if (atMeeting && !rows.approver?.[0]) throw createError({ statusCode: 404, message: "The approving meeting was not found." });

  const row = await readPaper(orgId, meetingId, "minutes", false);
  if (!row || row.posted_blocks == null || row.status === "draft") throw createError({ statusCode: 409, message: "Post the minutes before approving them." });

  const saved = await getTypedDirectus().request(
    (sdk as any).updateItem(
      PAPERS,
      row.id,
      { status: "approved", approved_at: date ?? new Date().toISOString().slice(0, 10), approved_at_meeting: atMeeting ?? null },
      { fields: [...PAPER_FIELDS] }
    )
  );
  return { kind: "minutes", paper: paperForWork({ ...row, ...saved }) };
});
