/**
 * GET /api/org/ideas?orgId=…|slug=…&status=&category=&mine=1&sort=new|supported|updated
 * — the community's ideas for the caller (docs/spec-ideas.md, "Routes").
 *
 * Each with its counts, the caller's own support, the linked decision's and
 * project's titles (a draft decision and a project not shown to members only
 * for whoever runs ideas), the first image, and the author as the caller may
 * have them: on an anonymous idea, "A neighbour" and no author for anyone but
 * its author and whoever runs ideas (core/shared/ideas/view.ts). Hidden ideas
 * only for whoever runs ideas, and the author's own.
 *
 * `category` is a category id, or `none` for ideas with no category. One
 * request: the role context, the ideas, their images and the caller's
 * supports.
 */
import { canSeeIdea, canSubmitIdea } from "#core/shared/ideas/access";
import { ideaListSort, ideaOut, parseIdeaListQuery } from "#core/shared/ideas/view";
import { refId } from "#core/shared/ideas/records";
import { IDEA_FIELDS, ideaImagesSpec, ideasOrgId, mySupportsSpec, readIdeasAs } from "#core/server/utils/idea-reads";

const LIST_LIMIT = 500;

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await ideasOrgId({ orgId: q.orgId, slug: q.slug });
  const list = parseIdeaListQuery(q);
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");

  const filter: Record<string, unknown> = { organization: { _eq: orgId } };
  if (list.status) filter.status = { _eq: list.status };
  if (list.category === "none") filter.category = { _null: true };
  else if (list.category) filter.category = { _eq: list.category };
  if (list.mine) filter.user_created = { _eq: userId };

  const { viewer, rows } = await readIdeasAs(event, orgId, {
    ideas: { collection: "hoa_ideas", filter, fields: [...IDEA_FIELDS], sort: ideaListSort(list.sort), limit: LIST_LIMIT },
    images: ideaImagesSpec(orgId, { organization: orgId }),
    supports: mySupportsSpec(orgId, userId),
  });

  const supported = new Set((rows.supports ?? []).map((s) => refId(s.idea)));
  const ideas = (rows.ideas ?? [])
    // Hidden ideas: whoever runs ideas, and the author's own (canSeeIdea).
    .filter((row) => canSeeIdea(row, viewer))
    .map((row) => ideaOut(row, viewer, { supported: supported.has(String(row.id)), images: rows.images }));

  return {
    ideas,
    query: list,
    viewer: { canRun: viewer.runs, canSubmit: canSubmitIdea(viewer) },
  };
});
