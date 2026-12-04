/**
 * POST /api/org/polls/:id/options/:optionId/files — multipart: `orgId` (or
 * `slug`), `kind` (`image` | `attachment`), `file` (docs/spec-decisions.md,
 * "Routes" and "Rich options").
 *
 * One image (JPEG, PNG or WebP, 4 MB at most, capped and re-encoded; at most 6
 * per option) or one attachment (a PDF, 10 MB at most; at most 5 per option),
 * stored as a decision record file (Records › Decisions, `record-decision`)
 * and added at the end of the option's list. `:optionId` is the option's key
 * or its row id. Served only through the asset proxy, to whoever may see the
 * decision.
 *
 * DRAFT only (409 `locked` once open). Who: whoever runs decisions.
 */
import { createItem } from "@directus/sdk";
import {
  OPTION_FILE_JUNCTIONS,
  decisionFileSpecs,
  optionFromPath,
  removeDecisionFiles,
  storeDecisionFile,
  type DecisionFileKind,
} from "#core/server/utils/decision-files";
import { decisionFileOut } from "#core/shared/decisions/files";
import { loadDecisionToEdit, OPTION_FIELDS } from "#core/server/utils/decision-reads";
import { MAX_OPTION_ATTACHMENTS, MAX_OPTION_IMAGES, refId } from "#core/shared/decisions/records";

export default defineEventHandler(async (event) => {
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim() ?? "";
  const pollId = decisionParam(event);
  const optionId = String(getRouterParam(event, "optionId") ?? "").trim();
  const orgId = await decisionOrgId({ orgId: field("orgId") || undefined, slug: field("slug") || undefined });
  const kind = field("kind") as DecisionFileKind;
  if (kind !== "image" && kind !== "attachment") {
    throw createError({ statusCode: 400, statusMessage: "Say whether the file is an image or an attachment.", data: { reason: "kind" } });
  }

  const ofPoll = { poll: { _eq: pollId }, organization: { _eq: orgId } };
  const { rows, userId } = await loadDecisionToEdit(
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
  const list = ((kind === "image" ? rows.dec_images : rows.dec_attachments) ?? []).filter(
    (j: any) => String(refId(j.hoa_poll_options_id)) === String(option.id)
  );
  const max = kind === "image" ? MAX_OPTION_IMAGES : MAX_OPTION_ATTACHMENTS;
  if (list.length >= max) {
    throw createError({
      statusCode: 400,
      statusMessage: kind === "image" ? `An option has at most ${max} images.` : `An option has at most ${max} attachments.`,
      data: { reason: kind === "image" ? "too_many_images" : "too_many_attachments" },
    });
  }

  const stored = await storeDecisionFile(orgId, userId, parts.find((p) => p.name === "file" && p.filename), kind);
  const sort = list.reduce((m: number, j: any) => Math.max(m, Number(j.sort) || 0), 0) + 1;
  try {
    await getTypedDirectus().request(
      createItem(OPTION_FILE_JUNCTIONS[kind], { hoa_poll_options_id: option.id, directus_files_id: stored.id, sort } as any)
    );
  } catch (e) {
    // Nothing names the file, so nothing would ever show or remove it.
    await removeDecisionFiles(orgId, [{ id: stored.id, filesize: stored.bytes }]);
    throw e;
  }
  return {
    option: String(option.key),
    kind,
    file: decisionFileOut({ id: stored.id, type: stored.type, filename_download: stored.filename, width: stored.width, height: stored.height }, sort),
  };
});
