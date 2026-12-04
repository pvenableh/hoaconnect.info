/**
 * POST /api/org/ideas/reports/:reportId/dismiss — { orgId|slug, note? }:
 * dismiss a report; the idea stays as it is (docs/spec-ideas.md,
 * "Moderation"). Whoever runs ideas.
 *
 * The report must be this community's (404 otherwise) and still open (409
 * once dismissed or actioned). Sets `status` dismissed, `resolution_note`
 * (optional, at most 1 000 characters), `resolved_by` and `resolved_at`. The
 * reporter may report the idea again afterwards: that is a new round, a new
 * report. A non-admin runner may not dismiss a report on their own idea (403
 * `own_idea`).
 */
import { updateItem } from "@directus/sdk";
import { MAX_RESOLUTION_NOTE_LENGTH } from "#core/shared/ideas/records";
import { ideaReportOut, resolutionNote } from "#core/shared/ideas/moderation";
import { IDEA_REPORT_FIELDS, ideaParam, ideasOrgId, readIdeasAs, requireRunsIdeas } from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const reportId = ideaParam(event, "reportId");
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { viewer, context, rows } = await readIdeasAs(event, orgId, {
    report: { collection: "hoa_idea_reports", filter: { id: { _eq: reportId }, organization: { _eq: orgId } }, fields: ["id", "status", "idea.user_created"], limit: 1 },
  });
  requireRunsIdeas(viewer, "Dismissing a report");
  const report = rows.report?.[0];
  if (!report) throw createError({ statusCode: 404, statusMessage: "No such report in this community." });
  if (report.status !== "open") throw createError({ statusCode: 409, statusMessage: "This report has already been resolved.", data: { reason: "resolved" } });
  if (!ideaReportOut(report, { userId, admin: context.hats.admin }).canDismiss) {
    throw createError({ statusCode: 403, statusMessage: "This report is about your own idea: another member who runs ideas will look at it.", data: { reason: "own_idea" } });
  }
  const note = resolutionNote(raw?.note);
  if (note.ok === false) throw createError({ statusCode: 400, statusMessage: `A note is at most ${MAX_RESOLUTION_NOTE_LENGTH} characters.`, data: { reason: "note_too_long" } });

  const now = new Date().toISOString();
  const updated: any = await getTypedDirectus().request(
    updateItem("hoa_idea_reports" as any, reportId, { status: "dismissed", resolution_note: note.note, resolved_by: userId, resolved_at: now } as any, { fields: [...IDEA_REPORT_FIELDS] } as any)
  );
  return { report: ideaReportOut(updated ?? { ...report, status: "dismissed", resolution_note: note.note, resolved_at: now, resolved_by: userId }, { userId, admin: context.hats.admin }) };
});
