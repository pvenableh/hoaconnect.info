/**
 * POST /api/org/money/approvals/[id]/withdraw — { orgId } (package 4.4a,
 * docs/spec-payments-desk.md §6.3, §6.4).
 *
 * Takes back a credit or a refund that is still waiting: whoever asked, or an
 * admin. The approval closes as superseded; nothing was booked, so nothing
 * moves. Guards, in order: money:read → the kind's module (approval-modules.ts)
 * → the asker or an admin → still waiting (409). An opening adjustment or a
 * paid-ahead list is withdrawn from the opening record, which also marks its
 * adjustment (409 points there).
 */
import { z } from "zod";

const body = z.object({ orgId: z.string().min(1, "orgId is required") }).strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  await requireMoneyRead(event, orgId);
  const approval = await loadApproval(orgId, String(getRouterParam(event, "id") || ""));
  await requireApprovalModule(event, orgId, approval.kind);
  const userId = String(session.user?.id ?? "");
  const admin = await checkAdminAccess(event, orgId);
  if (approval.requested_by !== userId && !admin.isAdmin) {
    throw createError({ statusCode: 403, message: "Only whoever asked, or an administrator, can withdraw this." });
  }
  if (approval.kind === "opening") throw createError({ statusCode: 409, message: "Withdraw an opening adjustment from the opening record.", data: { reason: "use_opening" } });
  if (approval.kind !== "credit" && approval.kind !== "refund") {
    throw createError({ statusCode: 409, message: "Only a credit or a refund is withdrawn here.", data: { reason: "kind" } });
  }
  if (!isOpen(approval.state)) throw createError({ statusCode: 409, message: "This approval is already settled.", data: { reason: "settled" } });

  const now = new Date().toISOString();
  await supersede(approval, now);
  return { state: "superseded" };
});
