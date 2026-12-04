/**
 * DELETE /api/org/polls/:id/options/:optionId/files/:fileId?orgId=|slug=
 * (docs/spec-decisions.md, "Routes"): take an image or an attachment off an
 * option of a DRAFT, and delete the file. 404 when the option is not this
 * decision's or does not name the file; 409 `locked` once open. Who: whoever
 * runs decisions.
 */
import { deleteItem } from "@directus/sdk";
import { decisionFileSpecs, optionFromPath, removeDecisionFiles, OPTION_FILE_JUNCTIONS } from "#core/server/utils/decision-files";
import { loadDecisionToEdit, OPTION_FIELDS } from "#core/server/utils/decision-reads";
import { refId } from "#core/shared/decisions/records";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const pollId = decisionParam(event);
  const optionId = String(getRouterParam(event, "optionId") ?? "").trim();
  const fileId = String(getRouterParam(event, "fileId") ?? "").trim();
  const orgId = await decisionOrgId({ orgId: q.orgId, slug: q.slug });

  const ofPoll = { poll: { _eq: pollId }, organization: { _eq: orgId } };
  const { rows } = await loadDecisionToEdit(
    event,
    orgId,
    pollId,
    {
      dec_options: { collection: "hoa_poll_options", filter: ofPoll, fields: [...OPTION_FIELDS], limit: -1 },
      ...decisionFileSpecs(orgId, pollId),
    },
    { draftOnly: true }
  );
  const option = optionFromPath(rows.dec_options, optionId);
  const ofOption = (j: any) => String(refId(j.hoa_poll_options_id)) === String(option.id) && refId(j.directus_files_id) === fileId;
  const image = (rows.dec_images ?? []).find(ofOption);
  const attachment = image ? null : (rows.dec_attachments ?? []).find(ofOption);
  const row = image ?? attachment;
  if (!row) throw createError({ statusCode: 404, statusMessage: "That file is not on this option." });

  await getTypedDirectus().request(deleteItem(image ? OPTION_FILE_JUNCTIONS.image : OPTION_FILE_JUNCTIONS.attachment, String(row.id)));
  await removeDecisionFiles(orgId, [row.directus_files_id]);
  return { deleted: fileId, option: String(option.key), kind: image ? "image" : "attachment" };
});
