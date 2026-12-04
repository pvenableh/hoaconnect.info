/**
 * DELETE /api/org/ideas/:id/images/:fileId?orgId=…|slug=…
 * (docs/spec-ideas.md, "Routes"): take a photo off an idea and delete the
 * file, giving its bytes back to the community's storage. 404 when the idea
 * does not name the file. Who: the author while the edit window is open, or
 * whoever runs ideas (`canEditIdeaImages`).
 */
import { deleteItem } from "@directus/sdk";
import { canEditIdeaImages } from "#core/shared/ideas/access";
import { refId } from "#core/shared/ideas/records";
import { IDEA_IMAGE_JUNCTION, removeIdeaFiles } from "#core/server/utils/idea-files";
import {
  countOf,
  ideaCommentersSpec,
  ideaImagesSpec,
  ideaParam,
  ideasOrgId,
  loadIdeaAs,
  othersCommentCount,
  supportCountSpec,
} from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const ideaId = ideaParam(event);
  const fileId = ideaParam(event, "fileId");
  const orgId = await ideasOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, idea, rows } = await loadIdeaAs(event, orgId, ideaId, {
    images: ideaImagesSpec(orgId, ideaId),
    supports: supportCountSpec(orgId, ideaId),
    commenters: ideaCommentersSpec(orgId, ideaId),
  });
  const activity = { supportCount: countOf(rows.supports), othersComments: othersCommentCount(rows.commenters, refId(idea.user_created)) };
  if (!canEditIdeaImages(idea, viewer, activity)) {
    throw createError({ statusCode: 403, statusMessage: "This idea's photos can no longer be changed.", data: { reason: "not_editable" } });
  }
  const row = (rows.images ?? []).find((j: any) => refId(j.directus_files_id) === fileId);
  if (!row) throw createError({ statusCode: 404, statusMessage: "That photo is not on this idea." });

  await getTypedDirectus().request(deleteItem(IDEA_IMAGE_JUNCTION as any, String(row.id)));
  await removeIdeaFiles(orgId, [row.directus_files_id]);
  return { deleted: fileId };
});
