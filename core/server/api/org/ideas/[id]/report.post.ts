/**
 * POST /api/org/ideas/:id/report — { orgId|slug, reason, details? }: report
 * an idea to whoever runs ideas (docs/spec-ideas.md, "Moderation"; Decided 2).
 *
 * Any active member, on an idea they can see that is not their own and not
 * hidden (`decideReport`). `reason`: spam · offensive · personal · duplicate ·
 * other; `details` at most 1 000 characters. One open report per (idea,
 * reporter): the id is `ideaReportId(idea, reporter, round)`, the round being
 * how many of the reporter's reports on the idea are already resolved (read
 * in the same request), so a second click on an open report, or two tabs at
 * once, answer `{ reported: true }` with the same report and write nothing.
 * A new report notifies whoever runs ideas (folded into one bell row), never
 * naming the reporter or the author.
 *
 * One read: the role context, the idea, the caller's reports on it and who
 * runs ideas.
 */
import { createItem } from "@directus/sdk";
import { REPORT_REFUSAL_TEXT, decideReport, type ReportRefusal } from "#core/shared/ideas/moderation";
import { reportNotice } from "#core/shared/ideas/notices";
import { ideaReportId } from "#core/server/utils/idea-ids";
import { ideaRunnerSpecs, ideaRunnersFrom, sendRunnerNotice } from "#core/server/utils/idea-notify";
import { ideaParam, ideasOrgId, loadIdeaAs } from "#core/server/utils/idea-reads";
import { isDuplicateRow } from "#core/server/utils/idea-support";

const REFUSAL_CODE: Record<ReportRefusal, number> = { not_allowed: 403, own_idea: 403, reason: 400, details_too_long: 400 };

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const now = new Date().toISOString();
  const { viewer, idea, rows } = await loadIdeaAs(event, orgId, ideaId, {
    mine: { collection: "hoa_idea_reports", filter: { idea: { _eq: ideaId }, organization: { _eq: orgId }, reporter: { _eq: userId } }, fields: ["id", "status"], limit: -1 },
    ...ideaRunnerSpecs(orgId, now),
  });

  const decision = decideReport(idea, viewer, { reason: raw?.reason, details: raw?.details }, rows.mine);
  if (decision.ok === false) {
    throw createError({ statusCode: REFUSAL_CODE[decision.refusal], statusMessage: REPORT_REFUSAL_TEXT[decision.refusal], data: { reason: decision.refusal } });
  }
  if ("already" in decision) return { reported: true, reportId: decision.reportId, created: false };

  const reportId = ideaReportId(ideaId, userId, decision.round);
  try {
    await getTypedDirectus().request(
      createItem(
        "hoa_idea_reports" as any,
        { id: reportId, idea: ideaId, organization: orgId, reporter: userId, reason: decision.reason, details: decision.details, status: "open" } as any,
        { fields: ["id"] } as any
      )
    );
  } catch (e) {
    // Another tab got there first: reported all the same.
    if (!isDuplicateRow(e)) throw e;
    return { reported: true, reportId, created: false };
  }

  const notice = reportNotice({ title: idea.title, reason: decision.reason, reporterUserId: userId, runnerUserIds: ideaRunnersFrom(rows, orgId, now) });
  const notified = await sendRunnerNotice(orgId, "report", notice, idea.title, userId);
  return { reported: true, reportId, created: true, notified };
});
