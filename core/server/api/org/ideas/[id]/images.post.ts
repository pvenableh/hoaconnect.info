/**
 * POST /api/org/ideas/:id/images — multipart: `orgId` (or `slug`), `file`
 * (docs/spec-ideas.md, "Routes" and "Images are record files").
 *
 * One photo (JPEG, PNG or WebP, 4 MB at most, capped and re-encoded; at most 4
 * per idea), stored as an idea record file (Records › Ideas, `record-idea`),
 * counted toward the community's storage, and added at the end of the idea's
 * images. Served only through the asset proxy, to whoever may see the idea.
 *
 * Who: the author while the edit window is open, or whoever runs ideas
 * (`canEditIdeaImages`). 404 for an idea of another community or one the
 * caller may not see.
 */
import { createItem } from "@directus/sdk";
import { canEditIdeaImages } from "#core/shared/ideas/access";
import { MAX_IDEA_IMAGES, refId } from "#core/shared/ideas/records";
import { IDEA_IMAGE_JUNCTION, removeIdeaFiles, storeIdeaImage } from "#core/server/utils/idea-files";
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
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim() ?? "";
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: field("orgId") || undefined, slug: field("slug") || undefined });
  const { viewer, idea, rows, userId } = await loadIdeaAs(event, orgId, ideaId, {
    images: ideaImagesSpec(orgId, ideaId),
    supports: supportCountSpec(orgId, ideaId),
    commenters: ideaCommentersSpec(orgId, ideaId),
  });
  const activity = { supportCount: countOf(rows.supports), othersComments: othersCommentCount(rows.commenters, refId(idea.user_created)) };
  if (!canEditIdeaImages(idea, viewer, activity)) {
    throw createError({ statusCode: 403, statusMessage: "This idea's photos can no longer be changed.", data: { reason: "not_editable" } });
  }
  const list = rows.images ?? [];
  if (list.length >= MAX_IDEA_IMAGES) {
    throw createError({ statusCode: 400, statusMessage: `An idea has at most ${MAX_IDEA_IMAGES} photos.`, data: { reason: "too_many_images" } });
  }

  const stored = await storeIdeaImage(orgId, userId, parts.find((p) => p.name === "file" && p.filename));
  const sort = list.reduce((m: number, j: any) => Math.max(m, Number(j.sort) || 0), 0) + 1;
  try {
    await getTypedDirectus().request(createItem(IDEA_IMAGE_JUNCTION as any, { hoa_ideas_id: ideaId, directus_files_id: stored.id, sort } as any, { fields: ["id"] } as any));
  } catch (e) {
    // Nothing names the file, so nothing would ever show or remove it.
    await removeIdeaFiles(orgId, [{ id: stored.id, filesize: stored.bytes }]);
    throw e;
  }
  return { image: { id: stored.id, type: stored.type, width: stored.width, height: stored.height, sort } };
});
