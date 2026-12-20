/**
 * POST /api/org/board-approvals/:id/decide — `{ orgId|slug, status, note? }`:
 * the board's sign-off (docs/spec-decision-track.md, slice 1). A board seat or
 * an admin. `passed`, `failed` or `tabled`; the last two need a note. A pending
 * or tabled approval only.
 *
 * Writes the approval, its ledger row, and moves the idea it came from:
 * passed → approved, failed → declined with the note. The approval is written
 * only if it is still as it was read (`updateApprovalIf`), so two answers at
 * once leave one. A failed ledger write (the approval's or the idea's) or an
 * idea that cannot follow does not undo the decision; it is reported.
 */
import { buildBoardApprovalEntry } from "#core/shared/ledger/entries";
import { checkDecide, DECIDE_REFUSAL_TEXT } from "#core/shared/track/approval";
import { fullName } from "#core/shared/members/display-name";
import { approvalOut, oneApprovalAtATime, updateApprovalIf } from "#core/server/utils/board-approvals";
import { approvalOrgId, loadApproval } from "#core/server/utils/board-approval-reads";
import { followIdea } from "#core/server/utils/board-approval-follow";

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
  if (String(approval.method ?? "sign_off") !== "sign_off") {
    throw createError({ statusCode: 409, statusMessage: "This is decided by a vote of the board. Use the vote, not a sign-off.", data: { reason: "method" } });
  }

  return oneApprovalAtATime(id, async () => {
    const now = new Date().toISOString();
    const patch = { status: to, note, decided_at: now, decided_by: userId };
    // Lands only on the approval as read: two board members answering at once
    // get one answer and a 409, not two ledger rows.
    const landed = await updateApprovalIf(
      orgId,
      id,
      { status: { _eq: approval.status }, decided_at: approval.decided_at ? { _eq: approval.decided_at } : { _null: true } },
      patch
    );
    if (!landed) throw createError({ statusCode: 409, statusMessage: DECIDE_REFUSAL_TEXT.already_decided, data: { reason: "already_decided" } });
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

    const followed = await followIdea({ orgId, ideaId: out.idea?.id, to, note, userId, sessionUser, organizationName, me: rows.me?.[0] });
    if (followed.ledgerFailed) recorded = false;
    const { ideaMoved, ideaError } = followed;

    return { approval: out, recorded, ideaMoved, ideaError };
  });
});
