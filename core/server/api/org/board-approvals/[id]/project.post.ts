/**
 * POST /api/org/board-approvals/:id/project — `{ orgId|slug, title?,
 * description?, budget_amount?, fileIds? }`: start the project of a passed
 * approval (docs/spec-decision-track.md, slice 1). Project write access.
 *
 * Every line defaults to the draft the sheet showed; `fileIds` narrows the
 * option's files. Creates the project through project-create.ts, links it to
 * the decision and approval, copies the files, and sets the approval's (and the
 * idea's) `project`. One project per approval.
 */
import { deleteItem, updateItem } from "@directus/sdk";
import { copyOptionFiles, handoffOf, handoffSpecs, oneApprovalAtATime, rereadApproval, updateApprovalIf } from "#core/server/utils/board-approvals";
import { approvalOrgId, loadApproval } from "#core/server/utils/board-approval-reads";
import { approvalDraft } from "#core/server/utils/board-approval-project";
import { createProject } from "#core/server/utils/project-create";
import { MAX_PROJECT_TITLE_LENGTH } from "#core/shared/track/handoff";

const alreadyLinked = (projectId: string | null) =>
  createError({ statusCode: 409, statusMessage: "This approval already has a project.", data: { reason: "already_linked", projectId } });

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await approvalOrgId({ orgId: raw.orgId, slug: raw.slug });
  const { id, approval, viewer, userId } = await loadApproval(event, orgId, {});
  if (!viewer.projectWrite) {
    throw createError({
      statusCode: 403,
      statusMessage: "Starting a project needs project access: an administrator, a manager with the projects grant, or a projects helper.",
      data: { reason: "project_write" },
    });
  }
  if (approval.status !== "passed") throw createError({ statusCode: 409, statusMessage: "The board has to approve this first.", data: { reason: "not_approved" } });
  // `project.id` is read expanded: a deleted project reads as no link.
  if (approval.project?.id) throw alreadyLinked(String(approval.project.id));

  const pollId: string | null = approval.decision?.id ?? null;
  const ideaId: string | null = approval.idea?.id ?? null;
  const read = await readItemsBatch({
    ...(pollId ? handoffSpecs(orgId, pollId) : {}),
    ...(ideaId ? { idea_link: { collection: "hoa_ideas", filter: { id: { _eq: ideaId }, organization: { _eq: orgId } }, fields: ["id", "status", "project.id"], limit: 1 } } : {}),
  });
  // The idea page can reverse an approval; a declined idea starts nothing.
  if (read.idea_link?.[0]?.status === "declined") {
    throw createError({ statusCode: 409, statusMessage: "The idea this came from is marked not going ahead.", data: { reason: "not_approved" } });
  }
  const { draft, files } = approvalDraft(approval, pollId ? handoffOf(read) : null);

  const title = (typeof raw.title === "string" ? raw.title.trim() : draft.title) || "";
  if (!title || title.length > MAX_PROJECT_TITLE_LENGTH) {
    throw createError({ statusCode: 400, statusMessage: `Give the project a title of at most ${MAX_PROJECT_TITLE_LENGTH} characters.` });
  }
  const description = raw.description === undefined ? draft.description : String(raw.description ?? "").replace(/\r\n/g, "\n").trim() || null;
  const budget = raw.budget_amount === undefined ? draft.budget_amount : raw.budget_amount === null || raw.budget_amount === "" ? null : Number(raw.budget_amount);
  if (budget !== null && !(Number.isFinite(budget) && budget >= 0)) {
    throw createError({ statusCode: 400, statusMessage: "A budget is an amount of zero or more." });
  }
  const wanted = Array.isArray(raw.fileIds) ? new Set(raw.fileIds.map(String)) : null;

  return oneApprovalAtATime(id, async () => {
    // Read again inside the lock: a second click, or the idea page, may have
    // started it while this request was reading.
    const fresh = await rereadApproval(orgId, id);
    if (fresh?.project?.id) throw alreadyLinked(String(fresh.project.id));
    if (fresh?.status !== "passed") throw createError({ statusCode: 409, statusMessage: "The board has to approve this first.", data: { reason: "not_approved" } });

    const directus = getTypedDirectus();
    const created: any = await createProject(orgId, { ...draft, title, description, budget_amount: budget }, userId);
    const projectId = String(created?.id ?? "");
    if (!projectId) throw createError({ statusCode: 502, statusMessage: "Couldn't create the project. Try again." });
    try {
      // The approval is claimed only while it has no project: another server
      // starting it at the same moment loses here, and its project is removed.
      if (!(await updateApprovalIf(orgId, id, { status: { _eq: "passed" }, project: { _null: true } }, { project: projectId }))) {
        throw alreadyLinked(null);
      }
      await directus.request(updateItem("hoa_projects" as any, projectId, { decision: pollId, board_approval: id } as any, { fields: ["id"] } as any));
    } catch (e) {
      // An unlinked project is one nobody asked for: take it back (the
      // approval's link to it goes with it, SET NULL).
      console.error("[board-approvals/project] link failed; removing the project:", (e as Error)?.message);
      await directus.request(deleteItem("hoa_projects", projectId)).catch(() => {});
      throw e;
    }
    if (ideaId && read.idea_link?.[0] && !read.idea_link[0].project?.id) {
      await directus
        .request(updateItem("hoa_ideas" as any, ideaId, { project: projectId } as any, { fields: ["id"] } as any))
        .catch((e: any) => console.error("[board-approvals/project] idea not linked:", e?.message ?? e));
    }
    const copied = await copyOptionFiles(orgId, userId, projectId, files.filter((f) => !wanted || wanted.has(f.id)));
    return { projectId, files: copied };
  });
});
