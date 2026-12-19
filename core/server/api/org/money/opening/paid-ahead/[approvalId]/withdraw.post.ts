/**
 * POST /api/org/money/opening/paid-ahead/[approvalId]/withdraw — { orgId }
 * (package PB.A; PB.7 for a list brought forward). Whoever asked, or an admin, while the board has not decided:
 * every line of the list becomes `withdrawn` and its approval closes as
 * superseded. Held notices are released: the next billing run tells those
 * homes their bills as they stand.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { fromWorksheet, readOpening, refuseOpening, requireOpeningWrite } from "#core/server/utils/opening";
import { closePaidAheadBatch, openingBatchOf } from "#core/server/utils/paid-ahead";
import { APPROVAL_FIELDS, isOpen, normaliseApproval, retireApprovalNotices } from "#core/server/utils/money-approvals";

const body = z.object({ orgId: z.string().min(1, "orgId is required") }).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  const approvalId = String(getRouterParam(event, "approvalId") || "");
  const ctx = await readOpening(orgId, {
    approval: { collection: "money_approvals", filter: { organization: { _eq: orgId }, id: { _eq: approvalId }, kind: { _eq: "opening" } }, fields: [...APPROVAL_FIELDS], limit: 1 },
  });
  const who = await requireOpeningWrite(event, ctx, { worksheet: fromWorksheet(ctx.adjustments.filter((a) => a.approvalId === approvalId)) });
  const row = ctx.read.approval?.[0];
  const approval = row ? normaliseApproval(row) : null;
  if (!approval || !openingBatchOf(approval.lines)) throw createError({ statusCode: 404, message: "No such list in this community." });
  if (!isOpen(approval.state)) refuseOpening(409, "The board has decided this list. A posted credit stays.", "decided");
  if (!who.isAdmin && approval.requested_by !== who.userId) throw createError({ statusCode: 403, message: "Only whoever asked, or an admin, can withdraw it." });
  const now = new Date().toISOString();
  const closed = await closePaidAheadBatch(orgId, approval.id, "withdrawn");
  await getTypedDirectus().request(updateItem("money_approvals" as any, approval.id, { state: "superseded", decided_at: now } as any));
  await retireApprovalNotices(approval.id, approval.requested_by);
  return { withdrawn: true, lines: closed };
});
