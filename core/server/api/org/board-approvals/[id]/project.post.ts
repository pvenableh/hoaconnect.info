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
import { alreadyLinked, applyDraftEdits, readApprovalHandoff, startApprovalProject } from "#core/server/utils/board-approval-start";
import { approvalOrgId, loadApproval } from "#core/server/utils/board-approval-reads";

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

  const handoff = await readApprovalHandoff(orgId, approval);
  const { draft, wanted } = applyDraftEdits(handoff.draft, raw);
  return startApprovalProject({ orgId, userId, approvalId: id, handoff, draft, wanted });
});
