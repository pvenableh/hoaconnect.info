/**
 * GET /api/org/meetings/[id]/papers/[kind]/pdf?orgId= — a meeting's agenda or
 * minutes as a PDF (docs/plan-meeting-papers.md §6). kind: agenda | minutes.
 *
 * The path is `…/[kind]/pdf`, not `…/[kind].pdf`: Nitro reads `[kind].pdf` as
 * one dynamic segment beside `[kind].get`, so the two would answer the same URLs.
 *
 * Anyone the meeting is open to (requireVisibleMeeting: 404 for the rest) gets
 * the POSTED paper: the stored file, or, when none is stored (the PDF failed at
 * post time, or the post was made before PDFs), a PDF drawn now from the posted
 * blocks. Before anything is posted it is a 404, whoever asks and whether or
 * not a draft exists, so a member cannot tell.
 *
 * `?draft=1` draws the working copy afresh, for whoever works meetings only. For
 * anyone else the parameter is ignored: they get what they would have got
 * without it, byte for byte, and no hint that a draft exists.
 */
import { drawPaperPdf, PAPER_PDF_MEETING_FIELDS, paperOrgSpec, paperPdfName, readStoredPaperPdf, storePaperPdf } from "#core/server/utils/meeting-paper-file";
import { meetingByIdSpec, readMeetingCaller, requireVisibleMeeting } from "#core/server/utils/meeting-audience";
import { paperKindParam, pdfFileIdOf, readPaper, storedBlocks } from "#core/server/utils/meeting-papers";
import { reconcileSignature } from "#core/server/utils/minutes-signature";
import { sendPdf } from "#core/server/utils/money-pdf";

export default defineEventHandler(async (event) => {
  const meetingId = String(getRouterParam(event, "id") || "");
  const query = getQuery(event);
  const orgId = String(query.orgId || "");
  if (!meetingId || !orgId) throw createError({ statusCode: 400, statusMessage: "id and orgId are required" });
  const kind = paperKindParam(event);

  const { viewer, rows } = await readMeetingCaller(event, orgId, {
    meeting: meetingByIdSpec(orgId, meetingId, PAPER_PDF_MEETING_FIELDS),
    org: paperOrgSpec(orgId),
  });
  const meeting = requireVisibleMeeting(rows.meeting?.[0], orgId, viewer);
  const org = rows.org?.[0];
  const row = await readPaper(orgId, meetingId, kind, true);
  const filename = paperPdfName(meeting, kind);

  if (viewer.works && String(query.draft ?? "") === "1") {
    if (!row) throw createError({ statusCode: 404, message: "There is nothing to draw yet: write it first." });
    const pdf = await drawPaperPdf({
      orgId,
      meeting,
      org,
      kind,
      status: row.status ?? "draft",
      blocks: storedBlocks(row.blocks),
      postedAt: row.posted_at,
      revisedAt: row.revised_at,
      approvedAt: row.status === "approved" ? row.approved_at : null,
      preview: true,
    });
    return sendPdf(event, pdf, filename);
  }

  if (!row || row.posted_blocks == null || (row.status !== "posted" && row.status !== "approved")) {
    throw createError({ statusCode: 404, message: "Nothing has been posted yet." });
  }
  const src = {
    orgId,
    meeting,
    org,
    kind,
    status: row.status,
    blocks: storedBlocks(row.posted_blocks),
    postedAt: row.posted_at,
    revisedAt: row.revised_at,
    approvedAt: row.status === "approved" ? row.approved_at : null,
  };
  // Signed minutes: only a signature that matches what they print now is drawn. A stale one is withdrawn here
  // and the stored file is drawn again without it, so a link to the file stops carrying it too.
  const signed = kind === "minutes" ? await reconcileSignature({ ...src, paperId: String(row.id) }, { withdraw: true }) : null;
  const signature = signed?.view ? { line: signed.view.line } : null;
  if (signed?.withdrew) {
    const session = await getUserSession(event);
    await storePaperPdf({ ...src, signature, paperId: String(row.id), userId: String((session?.user as { id?: unknown } | undefined)?.id ?? ""), oldFileId: pdfFileIdOf(row) });
  }
  const stored = await readStoredPaperPdf(pdfFileIdOf(row));
  if (stored) return sendPdf(event, stored, filename);
  return sendPdf(event, await drawPaperPdf({ ...src, signature }), filename);
});
