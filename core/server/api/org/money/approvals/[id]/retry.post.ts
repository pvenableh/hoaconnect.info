/**
 * POST /api/org/money/approvals/[id]/retry — { orgId } (package 4.4a,
 * docs/spec-payments-desk.md §6.4; D-30): Retry Refund.
 *
 * An approved refund Stripe did not take (not enough balance, too old) keeps
 * its error on the approval and stays approved. An administrator retries it
 * with the same idempotency key (`refund:<approval id>`), so a refund that
 * did go through after all is never sent twice. Also carries out an approved
 * credit whose booking stopped. Guards, in order: admin → Payments →
 * QuickBooks → approved and not yet carried out (409).
 */
import { z } from "zod";
import { requireOurs } from "#core/server/utils/quickbooks";
import { executeApproval } from "#core/server/utils/approval-execute";
import { ledgerActorFor } from "#core/server/utils/member-names";

const body = z.object({ orgId: z.string().min(1, "orgId is required") }).strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  const admin = await checkAdminAccess(event, orgId);
  if (!admin.isAdmin) throw createError({ statusCode: 403, message: "Only an administrator can retry this." });
  const approval = await loadApproval(orgId, String(getRouterParam(event, "id") || ""));
  await requireApprovalModule(event, orgId, approval.kind);
  await requireOurs(orgId, approval.kind === "credit" ? "credit" : approval.kind === "refund" ? "online_payment" : "charge");
  if (approval.kind !== "refund" && approval.kind !== "credit") throw createError({ statusCode: 409, message: "Only a credit or a refund is retried here.", data: { reason: "kind" } });
  if (approval.state !== "approved") throw createError({ statusCode: 409, message: "Only an approved one can be retried.", data: { reason: "not_approved" } });
  if (approval.executed_at) return { done: true, already: true, execution: approval.execution };

  const actor = await ledgerActorFor(orgId, (session.user ?? null) as Record<string, any> | null);
  const result = await executeApproval({ orgId, approval, actor, origin: await safeRequestOrigin(event).catch(() => null) });
  if (!result.done) throw createError({ statusCode: 502, message: result.error ?? "It did not go through.", data: { reason: "execution_failed" } });
  return { done: true, already: !!result.already, stripeRefundId: result.stripeRefundId ?? null, transactionId: result.transactionId ?? null };
});
