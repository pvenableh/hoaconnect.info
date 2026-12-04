/**
 * POST /api/org/ideas/:id/support — { orgId|slug }: support an idea
 * (docs/spec-ideas.md, "Routes"; Decided 3). Every active member who may
 * submit, once per idea, on an idea that is submitted, under review or
 * voting; not their own, not a hidden one (`decideSupport`). Idempotent: the
 * row id is a UUIDv5 of (idea, member), and supporting again answers as the
 * first time did. Keeps `support_count`. Answers `{ supported, supportCount }`.
 */
import { createItem } from "@directus/sdk";
import { decideSupport } from "#core/shared/ideas/access";
import { ideaSupportId } from "#core/server/utils/idea-ids";
import { ideaParam, ideasOrgId, loadIdeaAs, mySupportsSpec } from "#core/server/utils/idea-reads";
import { isDuplicateRow, recountIdeaSupport, supportRefused } from "#core/server/utils/idea-support";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { viewer, idea, rows } = await loadIdeaAs(event, orgId, ideaId, { mine: mySupportsSpec(orgId, userId, ideaId) });

  const supports = (rows.mine ?? []).length > 0;
  const decision = decideSupport(idea, viewer, supports);
  if (decision.ok === false && decision.reason !== "already") throw supportRefused(decision.reason);
  if (decision.ok) {
    try {
      await getTypedDirectus().request(
        createItem("hoa_idea_supports" as any, { id: ideaSupportId(ideaId, viewer.memberId!), idea: ideaId, organization: orgId, member: viewer.memberId, user: userId } as any, { fields: ["id"] } as any)
      );
    } catch (e) {
      // A second click, or another tab, got there first: supported all the same.
      if (!isDuplicateRow(e)) throw e;
    }
  }
  return { supported: true, supportCount: await recountIdeaSupport(orgId, ideaId) };
});
