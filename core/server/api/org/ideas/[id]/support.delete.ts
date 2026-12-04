/**
 * DELETE /api/org/ideas/:id/support?orgId=…|slug=… — withdraw the caller's
 * support (docs/spec-ideas.md, "Routes"; Decided 3), under the same rules as
 * giving one (`decideWithdrawSupport`): once the idea is approved, declined or
 * done the count it was decided with stays put. Idempotent: withdrawing a
 * support the caller does not give answers as if it had just gone. Keeps
 * `support_count`. Answers `{ supported, supportCount }`.
 */
import { deleteItems } from "@directus/sdk";
import { decideWithdrawSupport } from "#core/shared/ideas/access";
import { ideaParam, ideasOrgId, loadIdeaAs, mySupportsSpec } from "#core/server/utils/idea-reads";
import { recountIdeaSupport, supportRefused } from "#core/server/utils/idea-support";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: q.orgId, slug: q.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { viewer, idea, rows } = await loadIdeaAs(event, orgId, ideaId, { mine: mySupportsSpec(orgId, userId, ideaId) });

  const mine = (rows.mine ?? []).map((r) => String(r.id));
  const decision = decideWithdrawSupport(idea, viewer, mine.length > 0);
  if (decision.ok === false && decision.reason !== "not_supported") throw supportRefused(decision.reason);
  if (mine.length) await getTypedDirectus().request(deleteItems("hoa_idea_supports" as any, mine));
  return { supported: false, supportCount: await recountIdeaSupport(orgId, ideaId) };
});
