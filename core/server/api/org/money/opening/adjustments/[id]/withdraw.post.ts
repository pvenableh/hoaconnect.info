/**
 * POST /api/org/money/opening/adjustments/[id]/withdraw — { orgId } (package
 * 4.11, docs/spec-payments-desk.md §21.4). The requester or an admin, while
 * it waits: the adjustment becomes `withdrawn` and its approval closes as
 * superseded. A posted adjustment is never withdrawn: ask for another in the
 * other direction. The requester must still be able to write openings, or, for
 * an ask from the past-books worksheet, keep records (the Secretary, PB.9c).
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { fromWorksheet, readOpening, refuseOpening, requireOpeningWrite } from "#core/server/utils/opening";
import { openingBatchOf } from "#core/shared/money/paid-ahead";
import { retireApprovalNotices } from "#core/server/utils/money-approvals";

const body = z.object({ orgId: z.string().min(1, "orgId is required") }).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  const ctx = await readOpening(orgId, {
    batches: { collection: "money_approvals", filter: { organization: { _eq: orgId }, kind: { _eq: "opening" } }, fields: ["id", "lines"], limit: -1 },
  });
  const adj = ctx.adjustments.find((a) => a.id === String(getRouterParam(event, "id") || ""));
  const who = await requireOpeningWrite(event, ctx, { worksheet: fromWorksheet([adj]) });
  if (!adj) throw createError({ statusCode: 404, message: "No such adjustment in this community." });
  // A line of a batch goes with its list (PB.A, PB.7).
  const batch = adj.approvalId ? openingBatchOf((ctx.read.batches ?? []).find((r: any) => String(r.id) === adj.approvalId)?.lines) : null;
  if (batch) {
    refuseOpening(
      409,
      batch.batch === "paid_ahead" ? "This credit is one line of a paid-ahead list. Withdraw the list." : "This balance is one line of a list brought forward. Withdraw the list.",
      "batch_line",
    );
  }
  if (adj.status !== "proposed") refuseOpening(409, adj.status === "posted" ? "A posted adjustment stays. Ask for another in the other direction." : "This adjustment is already closed.", "closed");
  if (!who.isAdmin && adj.requestedBy !== who.userId) throw createError({ statusCode: 403, message: "Only whoever asked, or an admin, can withdraw it." });
  const now = new Date().toISOString();
  const d = getTypedDirectus();
  await d.request(updateItem("opening_adjustments" as any, adj.id, { status: "withdrawn" } as any));
  if (adj.approvalId) {
    await d.request(updateItem("money_approvals" as any, adj.approvalId, { state: "superseded", decided_at: now } as any));
    await retireApprovalNotices(adj.approvalId, adj.requestedBy);
  }
  return { withdrawn: true };
});
