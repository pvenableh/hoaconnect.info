/**
 * What an idea does when the board answers the approval it came from
 * (docs/spec-decision-track.md, slice 1; the same for a sign-off and a vote):
 * passed → approved, failed → declined with the note. Tabled moves nothing.
 * The decision stands whatever happens here: an idea that cannot follow is
 * reported, never undone.
 */
import { decideStatusChange, IDEA_STATUS_TEXT } from "#core/shared/ideas/status";
import type { IdeaStatus } from "#core/shared/ideas/records";
import { ideaSpec } from "#core/server/utils/idea-reads";
import { applyIdeaStatus } from "#core/server/utils/idea-status-apply";

export async function followIdea(input: {
  orgId: string;
  ideaId: string | null | undefined;
  to: "passed" | "failed" | "tabled";
  note: string | null;
  userId: string;
  sessionUser: any;
  organizationName: string | null;
  me: any;
}): Promise<{ ideaMoved: "approved" | "declined" | null; ideaError: string | null; ledgerFailed: boolean }> {
  const { orgId, ideaId, to, note, userId } = input;
  let ideaMoved: "approved" | "declined" | null = null;
  let ideaError: string | null = null;
  let ledgerFailed = false;
  if (!ideaId || to === "tabled") return { ideaMoved, ideaError, ledgerFailed };
  const target = to === "passed" ? "approved" : "declined";
  try {
    const read = await readItemsBatch({
      idea: ideaSpec(orgId, ideaId),
      supporters: { collection: "hoa_idea_supports", filter: { idea: { _eq: ideaId }, organization: { _eq: orgId } }, fields: ["user"], limit: -1 },
    });
    const idea = read.idea?.[0];
    const move = idea ? decideStatusChange({ from: idea.status, to: target, note, hasDecision: true, source: "run" }) : null;
    if (idea && move?.ok) {
      const applied = await applyIdeaStatus({ orgId, ideaId, idea, from: move.from, to: move.to, note: move.note, userId, sessionUser: input.sessionUser, organizationName: input.organizationName, me: input.me, supporters: read.supporters ?? [] });
      ideaMoved = target;
      // The idea's own ledger row (idea_approved, idea_declined) counts too.
      if (applied.recordError) ledgerFailed = true;
    } else if (idea && move && move.ok === false && move.reason !== "unchanged") {
      ideaError = `The decision was saved, but the idea it came from is marked “${IDEA_STATUS_TEXT[idea.status as IdeaStatus] ?? String(idea.status)}” and was left as it is. Change its status on the idea page if it should follow.`;
    }
  } catch (e: any) {
    console.error("[board-approvals] idea not moved:", e?.message ?? e);
    ideaError = "The decision was saved, but the idea it came from was not updated. Change its status on the idea page.";
  }
  return { ideaMoved, ideaError, ledgerFailed };
}
