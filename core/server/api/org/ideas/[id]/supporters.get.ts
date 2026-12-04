/**
 * GET /api/org/ideas/:id/supporters?orgId=…|slug=… — who supports an idea,
 * by name, with the date (docs/spec-ideas.md, "Routes"; Decided 3). For
 * whoever runs ideas only (`seesSupporters`); other members see the count and
 * nothing else. Oldest first. One request with the role context.
 */
import { seesSupporters } from "#core/shared/ideas/access";
import { personName } from "#core/shared/ideas/view";
import { refId } from "#core/shared/ideas/records";
import { ideaParam, ideasOrgId, loadIdeaAs } from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await loadIdeaAs(event, orgId, ideaId, {
    supporters: {
      collection: "hoa_idea_supports",
      filter: { idea: { _eq: ideaId }, organization: { _eq: orgId } },
      fields: ["id", "date_created", "member.id", "member.first_name", "member.last_name", "user"],
      sort: ["date_created"],
      limit: -1,
    },
  });
  if (!seesSupporters(viewer)) throw createError({ statusCode: 403, statusMessage: "Only whoever runs this community's ideas sees who supports one." });
  return {
    supporters: (rows.supporters ?? []).map((s) => ({
      memberId: refId(s.member),
      userId: refId(s.user),
      name: personName(typeof s.member === "object" ? s.member : null) ?? "A member",
      at: s.date_created ?? null,
    })),
  };
});
