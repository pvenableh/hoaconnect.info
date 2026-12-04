/**
 * DELETE /api/org/ideas/:id?orgId=…|slug=… — delete an idea and everything
 * that belongs to it (docs/spec-ideas.md, "Routes"): its image rows and their
 * files (record files, their bytes given back to the storage counter), its
 * supports, reports and history, and its comments with the reactions on them
 * (a comment's reports go with it: CASCADE).
 *
 * Who: its author while the edit window is open (`submitted`, no supports, no
 * comments from anyone else), or whoever runs ideas while the idea is
 * `submitted` or `under_review` and has never reached a ledger outcome
 * (`decideDeleteIdea`). Past that a runner gets a 409: the idea is on the
 * community's record, so hide it instead.
 * Another community's idea, or one the caller may not see, is a 404.
 * Everything is read in ONE request with the role context; the idea row goes
 * last, so a failed delete can be retried. Files go after the rows that name
 * them, best-effort (`removeIdeaFiles`): a file nothing names is served to no
 * one. A comment's own attachments are the commenter's uploads and are left
 * alone, as on a decision.
 */
import { deleteItem, deleteItems } from "@directus/sdk";
import { DELETE_REFUSAL_TEXT, decideDeleteIdea, hadLedgerOutcome } from "#core/shared/ideas/access";
import { refId } from "#core/shared/ideas/records";
import { removeIdeaFiles } from "#core/server/utils/idea-files";
import { IDEA_COMMENT_TARGET } from "#core/server/utils/idea-comments";
import { ideaCommentersSpec, ideaImagesSpec, ideaParam, ideasOrgId, loadIdeaAs, othersCommentCount } from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: q.orgId, slug: q.slug });
  const ofIdea = { idea: { _eq: ideaId }, organization: { _eq: orgId } };
  const { viewer, idea, rows } = await loadIdeaAs(event, orgId, ideaId, {
    images: ideaImagesSpec(orgId, ideaId),
    supports: { collection: "hoa_idea_supports", filter: ofIdea, fields: ["id"], limit: -1 },
    reports: { collection: "hoa_idea_reports", filter: ofIdea, fields: ["id"], limit: -1 },
    events: { collection: "hoa_idea_events", filter: ofIdea, fields: ["id", "to_status"], limit: -1 },
    comments: {
      collection: "hoa_comments",
      filter: { organization: { _eq: orgId }, target_collection: { _eq: IDEA_COMMENT_TARGET }, target_id: { _eq: ideaId } },
      fields: ["id"],
      limit: -1,
    },
    commenters: ideaCommentersSpec(orgId, ideaId),
  });
  const activity = {
    supportCount: (rows.supports ?? []).length,
    othersComments: othersCommentCount(rows.commenters, refId(idea.user_created)),
    hadOutcome: hadLedgerOutcome(rows.events),
  };
  const allowed = decideDeleteIdea(idea, viewer, activity);
  if (allowed.ok === false) {
    throw createError({
      statusCode: allowed.reason === "on_record" ? 409 : 403,
      statusMessage: DELETE_REFUSAL_TEXT[allowed.reason],
      data: { reason: allowed.reason },
    });
  }

  const ids = (list: any[] | undefined) => (list ?? []).map((r) => String(r.id)).filter(Boolean);
  const directus = getTypedDirectus();
  const removed: Record<string, number> = {};
  const drop = async (collection: string, list: string[]) => {
    removed[collection] = list.length;
    if (list.length) await directus.request(deleteItems(collection as any, list));
  };

  const commentIds = ids(rows.comments);
  if (commentIds.length) {
    await directus.request(
      deleteItems("hoa_reactions" as any, {
        filter: { organization: { _eq: orgId }, target_collection: { _eq: "hoa_comments" }, target_id: { _in: commentIds } },
      } as any)
    );
  }
  await drop("hoa_comments", commentIds);
  await drop("hoa_idea_supports", ids(rows.supports));
  await drop("hoa_idea_reports", ids(rows.reports));
  await drop("hoa_idea_events", ids(rows.events));
  await drop("hoa_ideas_images", ids(rows.images));
  await directus.request(deleteItem("hoa_ideas" as any, ideaId));

  const files = (rows.images ?? []).map((j: any) => j.directus_files_id);
  await removeIdeaFiles(orgId, files);
  return { deleted: ideaId, removed, files: files.length };
});
