/**
 * GET /api/org/board-approvals/:id/project?orgId|slug — what the hand-off sheet
 * shows before anything is created (docs/spec-decision-track.md, slice 1): the
 * project's lines and the chosen option's files.
 */
import { handoffOf, handoffSpecs } from "#core/server/utils/board-approvals";
import { approvalOrgId, loadApproval } from "#core/server/utils/board-approval-reads";
import { approvalDraft } from "#core/server/utils/board-approval-project";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await approvalOrgId({ orgId: query.orgId, slug: query.slug });
  const { approval } = await loadApproval(event, orgId);
  const pollId = approval.decision?.id;
  const handoff = pollId ? handoffOf(await readItemsBatch(handoffSpecs(orgId, pollId))) : null;
  return approvalDraft(approval, handoff);
});
