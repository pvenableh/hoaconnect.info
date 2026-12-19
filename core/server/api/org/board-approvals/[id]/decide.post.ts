/**
 * POST /api/org/board-approvals/:id/decide — `{ orgId|slug, status, note? }`:
 * the board's sign-off (docs/spec-decision-track.md, slice 1). A board seat or
 * an admin. `passed`, `failed` or `tabled`; the last two need a note. A pending
 * or tabled approval only.
 *
 * Writes the approval, its ledger row, and moves the idea it came from:
 * passed → approved, failed → declined with the note. A failed ledger or idea
 * write does not undo the decision; it is reported.
 */
import { updateItem } from "@directus/sdk";
import { buildBoardApprovalEntry } from "#core/shared/ledger/entries";
import { checkDecide, DECIDE_REFUSAL_TEXT } from "#core/shared/track/approval";
import { decideStatusChange } from "#core/shared/ideas/status";
import { fullName } from "#core/shared/members/display-name";
import { approvalOut, oneApprovalAtATime } from "#core/server/utils/board-approvals";
import { approvalOrgId, loadApproval } from "#core/server/utils/board-approval-reads";
import { ideaSpec } from "#core/server/utils/idea-reads";
import { applyIdeaStatus } from "#core/server/utils/idea-status-apply";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await approvalOrgId({ orgId: raw.orgId, slug: raw.slug });
  const session = await requireUserSession(event);
  const callerId = String((session.user as any)?.id ?? "");
  const { id, approval, viewer, userId, sessionUser, rows } = await loadApproval(event, orgId, {
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["name"], limit: 1 },
    me: { collection: "hoa_members", filter: { organization: { _eq: orgId }, user: { _eq: callerId } }, fields: ["first_name", "last_name"], limit: 1 },
  });
  if (!viewer.decides) throw createError({ statusCode: 403, statusMessage: "Only a board member or an administrator signs off." });
  const check = checkDecide(approval.status, raw.status, raw.note);
  if (check.ok === false) {
    throw createError({ statusCode: check.reason === "already_decided" ? 409 : 400, statusMessage: DECIDE_REFUSAL_TEXT[check.reason], data: { reason: check.reason } });
  }
  const { to, note } = check;

  return oneApprovalAtATime(id, async () => {
    const now = new Date().toISOString();
    const patch = { status: to, note, decided_at: now, decided_by: userId };
    await getTypedDirectus().request(updateItem("hoa_board_approvals" as any, id, patch as any, { fields: ["id"] } as any));
    const out = approvalOut({ ...approval, ...patch, decided_by: { id: userId, ...rows.me?.[0] } })!;
    const organizationName = rows.org?.[0]?.name ?? null;

    let recorded = false;
    try {
      await writeAuditEntry(
        buildBoardApprovalEntry({
          organizationId: orgId,
          organizationName,
          approval: { approvalId: id, ...out },
          status: to,
          note,
          actor: {
            userId,
            name: fullName(rows.me?.[0]) || fullName(sessionUser) || sessionUser?.email || "A board member",
            email: sessionUser?.email ?? null,
          },
          occurredAt: now,
        })
      );
      recorded = true;
    } catch (e: any) {
      console.error("[board-approvals/decide] ledger write failed:", e);
    }

    let ideaMoved: "approved" | "declined" | null = null;
    let ideaError: string | null = null;
    const ideaId = out.idea?.id;
    if (ideaId && to !== "tabled") {
      const target = to === "passed" ? "approved" : "declined";
      try {
        const read = await readItemsBatch({
          idea: ideaSpec(orgId, ideaId),
          supporters: { collection: "hoa_idea_supports", filter: { idea: { _eq: ideaId }, organization: { _eq: orgId } }, fields: ["user"], limit: -1 },
        });
        const idea = read.idea?.[0];
        const move = idea ? decideStatusChange({ from: idea.status, to: target, note, hasDecision: true, source: "run" }) : null;
        if (idea && move?.ok) {
          await applyIdeaStatus({ orgId, ideaId, idea, from: move.from, to: move.to, note: move.note, userId, sessionUser, organizationName, me: rows.me?.[0], supporters: read.supporters ?? [] });
          ideaMoved = target;
        }
      } catch (e: any) {
        console.error("[board-approvals/decide] idea not moved:", e?.message ?? e);
        ideaError = "The decision was saved, but the idea it came from was not updated. Change its status on the idea page.";
      }
    }

    return { approval: out, recorded, ideaMoved, ideaError };
  });
});
