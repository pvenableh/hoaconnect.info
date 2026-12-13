/**
 * POST /api/org/money/opening/paid-ahead/[approvalId]/hold — { orgId, hold }
 * (package PB.A). The fallback switch "Hold January notices until paid-ahead
 * credits are posted", on a batch still waiting for the board: while it is
 * on, the billing worker sends no new-bill notice to a listed home until that
 * home's credit posts, then tells it with the credit applied. Admin or the
 * Treasurer (the Secretary too for a list from the past-books worksheet,
 * PB.9c); module; QuickBooks; demo.
 */
import { z } from "zod";
import { fromWorksheet, readOpening, refuseOpening, requireOpeningWrite } from "#core/server/utils/opening";
import { paidAheadBatchOf, setPaidAheadHold } from "#core/server/utils/paid-ahead";
import { APPROVAL_FIELDS, isOpen, normaliseApproval } from "#core/server/utils/money-approvals";

const body = z.object({ orgId: z.string().min(1, "orgId is required"), hold: z.boolean() }).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, hold } = parsed.data;
  const approvalId = String(getRouterParam(event, "approvalId") || "");
  const ctx = await readOpening(orgId, {
    approval: { collection: "money_approvals", filter: { organization: { _eq: orgId }, id: { _eq: approvalId }, kind: { _eq: "opening" } }, fields: [...APPROVAL_FIELDS], limit: 1 },
  });
  await requireOpeningWrite(event, ctx, { worksheet: fromWorksheet(ctx.adjustments.filter((a) => a.approvalId === approvalId)) });
  const row = ctx.read.approval?.[0];
  const approval = row ? normaliseApproval(row) : null;
  const batch = approval ? paidAheadBatchOf(approval.lines) : null;
  if (!approval || !batch) throw createError({ statusCode: 404, message: "No such paid-ahead list in this community." });
  if (!isOpen(approval.state)) refuseOpening(409, "The board has decided this list; its credits are posted or closed.", "decided");
  if (batch.hold !== hold) await setPaidAheadHold(approval.id, batch, hold);
  return { hold };
});
