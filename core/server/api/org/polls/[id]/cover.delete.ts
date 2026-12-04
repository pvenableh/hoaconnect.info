/**
 * DELETE /api/org/polls/:id/cover?orgId=|slug= — remove a DRAFT's cover and
 * delete the file (see cover.post.ts). Who: whoever runs decisions.
 */
import { updateItem } from "@directus/sdk";
import { removeDecisionFiles } from "#core/server/utils/decision-files";
import { loadDecisionToEdit } from "#core/server/utils/decision-reads";
import { refId } from "#core/shared/decisions/records";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: q.orgId, slug: q.slug });
  const { poll, rows } = await loadDecisionToEdit(
    event,
    orgId,
    pollId,
    // The old cover's size, so its bytes go back to the storage counter.
    { dec_cover: { collection: "hoa_polls", filter: { id: { _eq: pollId }, organization: { _eq: orgId } }, fields: ["cover_image.id", "cover_image.filesize"], limit: 1 } },
    { draftOnly: true }
  );
  const oldCover = rows.dec_cover?.[0]?.cover_image;
  const previous = refId(poll.cover_image);
  if (!previous) return { deleted: null };
  await getTypedDirectus().request(updateItem("hoa_polls", pollId, { cover_image: null } as any));
  await removeDecisionFiles(orgId, [oldCover && typeof oldCover === "object" ? oldCover : previous]);
  return { deleted: previous };
});
