/**
 * POST /api/org/ideas/:id/status — { orgId|slug, status, note? }: move an idea
 * through review (docs/spec-ideas.md, "Statuses and the loop", "The ledger",
 * "Notifications"; Decided 6 and 9). Whoever runs ideas.
 *
 * The move is checked against the table (`decideStatusChange`): a move to
 * `declined` needs a note, and `voting` by hand needs a linked decision that
 * is open (it is meant to come from the decision opening; the decision's
 * status rides in the idea's read, `decision.status`). Then, in order:
 *
 *   1. the history row (`hoa_idea_events`, actor = the runner). Its id is a
 *      UUIDv5 of the idea, the move and the time the old status was set, so
 *      a second click or a racing tab fails here as a duplicate (409) and
 *      writes nothing more: the ledger row is written once;
 *   2. the idea: `status`, `status_note`, `status_changed_at`;
 *   3. the ledger row when the move is an outcome (`ideaLedgerOutcome`):
 *      idea_approved / idea_declined / idea_done, a reversal carrying the
 *      outcome it replaces, and declined → under_review as
 *      `idea_reconsidered`. Through `writeAuditEntry`, as a decision's close
 *      is; never the author. A failed ledger write does not undo the change;
 *      it is reported (`recorded`, `recordError`);
 *   4. the notices: the author (unless they made the change) and, on voting,
 *      approved, declined and done, the supporters.
 *
 * An approval by a board seat or an admin also leaves a passed `sign_off`
 * board approval, or completes the one waiting for the board.
 *
 * One read: the role context, the idea, its supporters, the community's name
 * and the caller's name in it (for the ledger's actor).
 */
import { decideStatusChange, STATUS_REFUSAL_TEXT, type StatusRefusal } from "#core/shared/ideas/status";
import { refId } from "#core/shared/ideas/records";
import { ideaOut } from "#core/shared/ideas/view";
import { applyIdeaStatus } from "#core/server/utils/idea-status-apply";
import { ideaApprovals, ideaApprovalsSpec, recordIdeaSignOff } from "#core/server/utils/board-approvals";
import { ideaParam, ideasOrgId, loadIdeaAs, requireRunsIdeas } from "#core/server/utils/idea-reads";

const REFUSAL_CODE: Record<StatusRefusal, number> = {
  unknown_status: 400,
  unchanged: 409,
  not_allowed: 409,
  note_required: 400,
  note_too_long: 400,
  no_decision: 409,
  decision_not_open: 409,
};

/** The linked decision's status, as the idea's read expands it. */
const decisionStatusOf = (d: unknown): string | null => (d && typeof d === "object" ? ((d as any).status ?? null) : null);

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { viewer, context, idea, rows } = await loadIdeaAs(event, orgId, ideaId, {
    supporters: { collection: "hoa_idea_supports", filter: { idea: { _eq: ideaId }, organization: { _eq: orgId } }, fields: ["user"], limit: -1 },
    approvals: ideaApprovalsSpec(orgId, ideaId),
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["name"], limit: 1 },
    me: { collection: "hoa_members", filter: { organization: { _eq: orgId }, user: { _eq: userId } }, fields: ["first_name", "last_name"], limit: 1 },
  });
  requireRunsIdeas(viewer, "Moving an idea through review");

  const decision = decideStatusChange({ from: idea.status, to: raw?.status, note: raw?.note, hasDecision: !!refId(idea.decision), decisionStatus: decisionStatusOf(idea.decision), source: "run" });
  if (decision.ok === false) {
    throw createError({ statusCode: REFUSAL_CODE[decision.reason], statusMessage: STATUS_REFUSAL_TEXT[decision.reason], data: { reason: decision.reason } });
  }
  const { from, to, note } = decision;
  const applied = await applyIdeaStatus({
    orgId,
    ideaId,
    idea,
    from,
    to,
    note,
    userId,
    sessionUser: session.user,
    organizationName: rows.org?.[0]?.name ?? null,
    me: rows.me?.[0],
    supporters: rows.supporters ?? [],
  });
  // "Approved" on the idea page is a sign-off, so the record is the same as the
  // board panel's (docs/spec-decision-track.md, "The idea follows").
  // A sign-off is a board seat's or an admin's; a `feedback` helper approves the idea only.
  let recorded = applied.recorded;
  let recordError = applied.recordError;
  if (to === "approved" && from !== "done") {
    const decides = context.hats.admin || context.hats.board;
    const found = decides ? await ideaApprovals(orgId, idea, rows.approvals) : [];
    const signed = await recordIdeaSignOff(orgId, idea, found, { userId, sessionUser: session.user, me: rows.me?.[0], organizationName: rows.org?.[0]?.name ?? null }, note, decides);
    // The board's ledger row counts too, as on the decision page.
    if (signed && !signed.recorded) {
      recorded = false;
      recordError = recordError ?? signed.error;
    }
  }

  return { idea: ideaOut(applied.row, viewer), from, to, ledger: applied.ledger, recorded, recordError, notified: applied.notified };
});
