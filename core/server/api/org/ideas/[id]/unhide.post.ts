/**
 * POST /api/org/ideas/:id/unhide — { orgId|slug }: show a hidden idea to
 * members again (docs/spec-ideas.md, "Moderation": unhiding is allowed and
 * logged). Whoever runs ideas.
 *
 * Clears `is_hidden` and `hidden_reason` and writes a history row (status
 * kept, note "Shown again"; members other than the author never see it).
 * Reports resolved by the hiding stay resolved. No notice: the spec tells the
 * author on hiding only. Unhiding an idea that is not hidden changes nothing.
 */
import { createItem, updateItem } from "@directus/sdk";
import { UNHIDDEN_NOTE } from "#core/shared/ideas/moderation";
import { statusOf } from "#core/shared/ideas/records";
import { ideaOut } from "#core/shared/ideas/view";
import { IDEA_FIELDS, ideaParam, ideasOrgId, loadIdeaAs, requireRunsIdeas } from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { viewer, idea } = await loadIdeaAs(event, orgId, ideaId, {});
  requireRunsIdeas(viewer, "Showing a hidden idea again");
  if (idea.is_hidden !== true) return { idea: ideaOut(idea, viewer), hidden: false, changed: false };

  const now = new Date().toISOString();
  const directus = getTypedDirectus();
  const updated: any = await directus.request(
    updateItem("hoa_ideas" as any, ideaId, { is_hidden: false, hidden_reason: null } as any, { fields: [...IDEA_FIELDS] } as any)
  );
  const status = statusOf(idea.status) ?? "submitted";
  await directus.request(
    createItem("hoa_idea_events" as any, { idea: ideaId, organization: orgId, from_status: status, to_status: status, note: UNHIDDEN_NOTE, actor: userId, at: now } as any, { fields: ["id"] } as any)
  );
  return { idea: ideaOut({ ...idea, ...(updated ?? { is_hidden: false, hidden_reason: null }) }, viewer), hidden: false, changed: true };
});
