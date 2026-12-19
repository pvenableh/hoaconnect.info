/**
 * POST /api/org/board-approvals — `{ orgId|slug, decisionId, optionId?, motion? }`:
 * send a closed decision to the board (docs/spec-decision-track.md, slice 1).
 * A board seat or an admin.
 *
 * With a chosen option the option and motion default to it; otherwise (tied,
 * not passed, no quorum, no votes) the board names the option itself. The
 * option is frozen onto the record. One approval per decision: a second call
 * answers the one there is (`created: false`).
 */
import { createItem } from "@directus/sdk";
import { approvalOut, approvalsSpec, decisionApprovalId, handoffOf, handoffSpecs, oneApprovalAtATime, rereadApproval } from "#core/server/utils/board-approvals";
import { isDuplicateRow } from "#core/server/utils/idea-support";
import { approvalOrgId, readApprovalsAs } from "#core/server/utils/board-approval-reads";
import { linkedIdeasSpec } from "#core/server/utils/idea-reads";
import { MAX_MOTION_LENGTH } from "#core/shared/track/records";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await approvalOrgId({ orgId: raw.orgId, slug: raw.slug });
  const pollId = typeof raw.decisionId === "string" ? raw.decisionId.trim() : "";
  if (!pollId) throw createError({ statusCode: 400, statusMessage: "A decision is required." });

  const { viewer, rows } = await readApprovalsAs(event, orgId, {
    ...handoffSpecs(orgId, pollId),
    approvals: approvalsSpec(orgId, { decision: { _eq: pollId } }),
    idea: linkedIdeasSpec(orgId, "decision", pollId),
  });
  if (!viewer.decides) throw createError({ statusCode: 403, statusMessage: "Only a board member or an administrator takes a decision to the board." });
  const handoff = handoffOf(rows);
  if (!handoff) throw createError({ statusCode: 404, statusMessage: "No such decision in this community." });
  if (rows.approvals?.[0]) return { approval: approvalOut(rows.approvals[0]), created: false };
  if (!handoff.closed) throw createError({ statusCode: 409, statusMessage: "The vote is still open. Send it to the board once it closes.", data: { reason: "not_closed" } });

  const key = (typeof raw.optionId === "string" && raw.optionId.trim()) || handoff.chosenKey;
  const option = handoff.options.find((o) => o.key === key);
  if (!option) throw createError({ statusCode: 400, statusMessage: "Choose which option the board is voting on.", data: { reason: "option_required" } });
  // The pre-filled motion says the voters chose it; a hand-picked option needs its own words.
  const written = typeof raw.motion === "string" ? raw.motion.trim() : "";
  const motion = written || (key === handoff.chosenKey ? option.motion : "");
  if (!motion) throw createError({ statusCode: 400, statusMessage: "Write the motion the board is voting on.", data: { reason: "motion_required" } });
  if (motion.length > MAX_MOTION_LENGTH) throw createError({ statusCode: 400, statusMessage: `A motion is at most ${MAX_MOTION_LENGTH} characters.`, data: { reason: "motion_too_long" } });

  const id = decisionApprovalId(pollId);
  return oneApprovalAtATime(id, async () => {
    const row = {
      id,
      organization: orgId,
      decision: pollId,
      idea: rows.idea?.[0]?.id ?? null,
      option_id: option.key,
      option_label: option.label,
      option_cost: option.cost,
      motion,
      method: "sign_off",
      status: "pending",
    };
    try {
      await getTypedDirectus().request(createItem("hoa_board_approvals" as any, row as any, { fields: ["id"] } as any));
    } catch (e) {
      // Sent from another server at the same moment: the id is the decision's, so answer that one.
      if (!isDuplicateRow(e)) throw e;
      return { approval: approvalOut(await rereadApproval(orgId, id)), created: false };
    }
    const title = String(handoff.decision.title ?? "");
    return { approval: approvalOut({ ...row, decision: { id: pollId, title }, idea: rows.idea?.[0] ?? null }), created: true };
  });
});
