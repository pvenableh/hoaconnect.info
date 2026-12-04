/**
 * DELETE /api/org/polls/:id?orgId=|slug= — throw away a DRAFT decision and
 * everything that belongs to it (docs/spec-decisions.md, "Decided" 6).
 *
 *   draft   deleted, with its options (their image and attachment junction
 *           rows go with them), every option file and the cover (record
 *           files, their bytes given back to the storage counter), any
 *           eligibility, vote and vote-log rows, and its comments with the
 *           reactions on them (reports go with a comment: CASCADE)
 *   open    409 `locked`: votes were cast against it; close it instead
 *   closed  409 `locked`: its result is the community's record
 *
 * Who: whoever may edit it (`loadDecisionToEdit`, as PATCH and PUT /options).
 * Another community's decision is a 404. Everything is read in ONE request
 * with the role context; the decision row goes last, so a failed delete can be
 * retried. Files go after the rows that name them, best-effort
 * (`removeDecisionFiles`): a file nothing names is served to no one.
 *
 * A comment's own attachments are the commenter's uploads, not decision record
 * files, and are left alone.
 */
import { deleteItem, deleteItems } from "@directus/sdk";
import { decisionFileSpecs, removeDecisionFiles } from "#core/server/utils/decision-files";
import { loadDecisionToEdit } from "#core/server/utils/decision-reads";
import { DECISION_COMMENT_TARGET } from "#core/server/utils/decision-comments";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: q.orgId, slug: q.slug });

  const ofPoll = { poll: { _eq: pollId }, organization: { _eq: orgId } };
  const { rows } = await loadDecisionToEdit(
    event,
    orgId,
    pollId,
    {
      dec_options: { collection: "hoa_poll_options", filter: ofPoll, fields: ["id"], limit: -1 },
      dec_eligible: { collection: "hoa_poll_eligible_units", filter: ofPoll, fields: ["id"], limit: -1 },
      dec_votes: { collection: "hoa_poll_votes", filter: ofPoll, fields: ["id"], limit: -1 },
      dec_log: { collection: "hoa_poll_vote_log", filter: ofPoll, fields: ["id"], limit: -1 },
      dec_comments: {
        collection: "hoa_comments",
        filter: { organization: { _eq: orgId }, target_collection: { _eq: DECISION_COMMENT_TARGET }, target_id: { _eq: pollId } },
        fields: ["id"],
        limit: -1,
      },
      // The cover's size, so its bytes go back to the storage counter.
      dec_cover: { collection: "hoa_polls", filter: { id: { _eq: pollId }, organization: { _eq: orgId } }, fields: ["cover_image.id", "cover_image.filesize"], limit: 1 },
      ...decisionFileSpecs(orgId, pollId),
    },
    { draftOnly: true }
  );

  const ids = (list: any[] | undefined) => (list ?? []).map((r) => String(r.id)).filter(Boolean);
  const directus = getTypedDirectus();
  const removed: Record<string, number> = {};
  const drop = async (collection: string, list: string[]) => {
    removed[collection] = list.length;
    if (list.length) await directus.request(deleteItems(collection as any, list));
  };

  const commentIds = ids(rows.dec_comments);
  if (commentIds.length) {
    await directus.request(
      deleteItems("hoa_reactions" as any, {
        filter: { organization: { _eq: orgId }, target_collection: { _eq: "hoa_comments" }, target_id: { _in: commentIds } },
      } as any)
    );
  }
  await drop("hoa_comments", commentIds);
  await drop("hoa_poll_vote_log", ids(rows.dec_log));
  await drop("hoa_poll_votes", ids(rows.dec_votes));
  await drop("hoa_poll_eligible_units", ids(rows.dec_eligible));
  // The image and attachment junction rows go with their option (CASCADE).
  await drop("hoa_poll_options", ids(rows.dec_options));
  await directus.request(deleteItem("hoa_polls", pollId));

  const cover = rows.dec_cover?.[0]?.cover_image;
  const files = [...(rows.dec_images ?? []), ...(rows.dec_attachments ?? [])].map((j: any) => j.directus_files_id);
  if (cover) files.push(cover);
  await removeDecisionFiles(orgId, files);

  return { deleted: pollId, removed, files: files.length };
});
