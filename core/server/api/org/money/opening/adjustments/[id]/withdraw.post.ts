/**
 * POST /api/org/money/opening/adjustments/[id]/withdraw — { orgId } (package
 * 4.11, docs/spec-payments-desk.md §21.4). The requester or an admin, while
 * it waits: the adjustment becomes `withdrawn` and its approval closes as
 * superseded. A posted adjustment is never withdrawn: ask for another in the
 * other direction.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { readOpening, refuseOpening, requireOpeningWrite } from "#core/server/utils/opening";

const body = z.object({ orgId: z.string().min(1, "orgId is required") }).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  const ctx = await readOpening(orgId);
  const who = await requireOpeningWrite(event, ctx);
  const adj = ctx.adjustments.find((a) => a.id === String(getRouterParam(event, "id") || ""));
  if (!adj) throw createError({ statusCode: 404, message: "No such adjustment in this community." });
  if (adj.status !== "proposed") refuseOpening(409, adj.status === "posted" ? "A posted adjustment stays. Ask for another in the other direction." : "This adjustment is already closed.", "closed");
  if (!who.isAdmin && adj.requestedBy !== who.userId) throw createError({ statusCode: 403, message: "Only whoever asked, or an admin, can withdraw it." });
  const now = new Date().toISOString();
  const d = getTypedDirectus();
  await d.request(updateItem("opening_adjustments" as any, adj.id, { status: "withdrawn" } as any));
  if (adj.approvalId) await d.request(updateItem("money_approvals" as any, adj.approvalId, { state: "superseded", decided_at: now } as any));
  return { withdrawn: true };
});
