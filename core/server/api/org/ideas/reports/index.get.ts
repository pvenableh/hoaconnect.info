/**
 * GET /api/org/ideas/reports?orgId=…|slug=…[&status=open] — the Moderation
 * page's "Reported ideas" section (docs/spec-ideas.md, "Moderation"). Whoever
 * runs ideas.
 *
 * The community's idea reports, open ones first, then newest: each with the
 * idea's title (and whether it is hidden now), the reporter's name, the
 * reason, the details, and for a resolved one who resolved it, when and the
 * note. `?status=open` gives only the open ones. Never the idea's author: an
 * anonymous idea's author is not the moderation section's business, and a
 * named one's is on the idea page. On a report against the caller's own idea
 * the reporter is withheld, and only an admin may dismiss it (`ideaReportOut`). At most 500, newest first.
 *
 * One read: the role context and the reports.
 */
import { ideaReportOut, sortReports } from "#core/shared/ideas/moderation";
import { IDEA_REPORT_FIELDS, ideasOrgId, readIdeasAs, requireRunsIdeas } from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await ideasOrgId({ orgId: q.orgId, slug: q.slug });
  const onlyOpen = q.status === "open";
  const { viewer, userId, context, rows } = await readIdeasAs(event, orgId, {
    reports: {
      collection: "hoa_idea_reports",
      filter: { organization: { _eq: orgId }, idea: { organization: { _eq: orgId } }, ...(onlyOpen ? { status: { _eq: "open" } } : {}) },
      fields: [...IDEA_REPORT_FIELDS],
      sort: ["-date_created"],
      limit: 500,
    },
  });
  requireRunsIdeas(viewer, "The reported ideas list");
  const reports = sortReports((rows.reports ?? []).map((r) => ideaReportOut(r, { userId, admin: context.hats.admin })));
  return { reports, open: reports.filter((r) => r.status === "open").length };
});
