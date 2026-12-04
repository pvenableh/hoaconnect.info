/**
 * POST /api/org/polls/:id/cover — multipart: `orgId` (or `slug`), `file`
 * (docs/spec-decisions.md, "The records": `cover_image`). One image (JPEG, PNG
 * or WebP, 4 MB at most, capped and re-encoded), stored as a decision record
 * file and set as the DRAFT's cover; the cover it replaces is deleted.
 * Served only through the asset proxy, to whoever may see the decision.
 *
 * Not in the spec's route table, which lists only option files; the editor
 * (step 5) needs a way to set the cover the records and the proxy rule
 * already name. Draft only, as the options are. Who: whoever runs decisions.
 */
import { updateItem } from "@directus/sdk";
import { removeDecisionFiles, storeDecisionFile } from "#core/server/utils/decision-files";
import { decisionFileOut } from "#core/shared/decisions/files";
import { loadDecisionToEdit } from "#core/server/utils/decision-reads";
import { refId } from "#core/shared/decisions/records";

export default defineEventHandler(async (event) => {
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim() ?? "";
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: field("orgId") || undefined, slug: field("slug") || undefined });
  const { poll, userId, rows } = await loadDecisionToEdit(
    event,
    orgId,
    pollId,
    // The old cover's size, so its bytes go back to the storage counter.
    { dec_cover: { collection: "hoa_polls", filter: { id: { _eq: pollId }, organization: { _eq: orgId } }, fields: ["cover_image.id", "cover_image.filesize"], limit: 1 } },
    { draftOnly: true }
  );
  const oldCover = rows.dec_cover?.[0]?.cover_image;
  const previous = refId(poll.cover_image);

  const stored = await storeDecisionFile(orgId, userId, parts.find((p) => p.name === "file" && p.filename), "image");
  try {
    await getTypedDirectus().request(updateItem("hoa_polls", pollId, { cover_image: stored.id } as any));
  } catch (e) {
    await removeDecisionFiles(orgId, [{ id: stored.id, filesize: stored.bytes }]);
    throw e;
  }
  if (previous && previous !== stored.id) await removeDecisionFiles(orgId, [oldCover && typeof oldCover === "object" ? oldCover : previous]);
  return {
    cover: decisionFileOut({ id: stored.id, type: stored.type, filename_download: stored.filename, width: stored.width, height: stored.height }),
  };
});
