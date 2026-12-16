/**
 * POST /api/org/meetings/[id]/papers/minutes/approve — { orgId, date?, atMeeting?, seen? }:
 * mark the posted minutes approved (docs/plan-meeting-papers.md §4, §11.4).
 *
 * Writing and posting are the meetings grant's; approving is an admin's or a
 * board seat's alone. Only minutes are approved, only once posted. `date` is
 * the day they were approved (YYYY-MM-DD, default today in UTC) and `atMeeting`
 * optionally the meeting that approved them, which must be this community's.
 *
 * `seen` is the posting the approver read (its `revised_at`, or `posted_at` when it was never revised):
 * when changes were posted since, it is a 409, so nobody approves wording they have not read.
 *
 * Approving refreshes the stored PDF so it stops saying "draft". That is
 * best-effort: a PDF that cannot be drawn is logged and the approval stands.
 */
import * as sdk from "@directus/sdk";
import { z } from "zod";
import { mayApproveMinutes, meetingByIdSpec, readMeetingCaller, requireVisibleMeeting } from "#core/server/utils/meeting-audience";
import { PAPER_PDF_MEETING_FIELDS, paperOrgSpec, storePaperPdf } from "#core/server/utils/meeting-paper-file";
import { reconcileSignature } from "#core/server/utils/minutes-signature";
import { PAPER_FIELDS, PAPERS, paperForWork, paperKindParam, pdfFileIdOf, readPaper, sameInstant, storedBlocks } from "#core/server/utils/meeting-papers";

const body = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-14.").optional(),
  atMeeting: z.string().min(1).max(64).nullable().optional(),
  seen: z.string().max(40).nullable().optional(),
});

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = String(raw?.orgId || "");
  const meetingId = String(getRouterParam(event, "id") || "");
  if (!orgId || !meetingId) throw createError({ statusCode: 400, message: "id and orgId are required" });
  if (paperKindParam(event) !== "minutes") throw createError({ statusCode: 400, message: "Only minutes are approved." });
  const parsed = body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the request." });
  const { date, atMeeting, seen } = parsed.data;

  const { context, viewer, rows } = await readMeetingCaller(event, orgId, {
    meeting: meetingByIdSpec(orgId, meetingId, PAPER_PDF_MEETING_FIELDS),
    org: paperOrgSpec(orgId),
    ...(atMeeting ? { approver: meetingByIdSpec(orgId, atMeeting) } : {}),
  } as { meeting: ReturnType<typeof meetingByIdSpec>; org: ReturnType<typeof paperOrgSpec>; approver: ReturnType<typeof meetingByIdSpec> });
  if (!mayApproveMinutes(context, viewer)) {
    throw createError({ statusCode: 403, message: "Only an admin or a board member can approve minutes." });
  }
  requireVisibleMeeting(rows.meeting?.[0], orgId, viewer);
  if (atMeeting && !rows.approver?.[0]) throw createError({ statusCode: 404, message: "The approving meeting was not found." });

  const row = await readPaper(orgId, meetingId, "minutes", false);
  if (!row || row.posted_blocks == null || row.status === "draft") throw createError({ statusCode: 409, message: "Post the minutes before approving them." });
  if (seen && !sameInstant(row.revised_at ?? row.posted_at, seen)) {
    throw createError({ statusCode: 409, message: "These minutes were changed since you opened them. Open them again and read the new version before approving." });
  }

  const saved = (await getTypedDirectus().request(
    (sdk as any).updateItem(
      PAPERS,
      row.id,
      { status: "approved", approved_at: date ?? new Date().toISOString().slice(0, 10), approved_at_meeting: atMeeting ?? null },
      { fields: [...PAPER_FIELDS] }
    )
  )) as Record<string, unknown>;
  const after = { ...row, ...saved };
  const session = await getUserSession(event);
  // Approving changes what the minutes print: a signature for any other version is withdrawn (there can be none standing after a repost).
  const signed = await reconcileSignature(
    { orgId, paperId: String(row.id), meeting: rows.meeting[0]!, org: rows.org?.[0], kind: "minutes", status: "approved", blocks: storedBlocks(row.posted_blocks), postedAt: row.posted_at, revisedAt: row.revised_at, approvedAt: after.approved_at },
    { withdraw: true }
  );
  const pdfId = await storePaperPdf({
    signature: signed.view ? { line: signed.view.line } : null,
    orgId,
    userId: String((session?.user as { id?: unknown } | undefined)?.id ?? ""),
    paperId: String(row.id),
    oldFileId: pdfFileIdOf(row),
    meeting: rows.meeting[0]!,
    org: rows.org?.[0],
    kind: "minutes",
    status: "approved",
    blocks: storedBlocks(row.posted_blocks),
    postedAt: row.posted_at,
    revisedAt: row.revised_at,
    approvedAt: after.approved_at,
  });
  if (pdfId) after.pdf_file = pdfId;
  return { kind: "minutes", pdf: pdfId != null, paper: paperForWork(after) };
});
