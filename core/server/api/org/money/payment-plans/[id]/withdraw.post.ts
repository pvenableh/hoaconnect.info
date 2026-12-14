/**
 * POST /api/org/money/payment-plans/[id]/withdraw — { orgId }
 * (docs/spec-payment-plans.md §5.3). Takes back an asked plan: the approval
 * closes as superseded and the hold ends. A running plan cannot be withdrawn.
 *
 * Guards, in order: a member of the community → the owner, their
 * representative, whoever asked, or an admin → Payments → QuickBooks → the
 * demo → still asked (409).
 */
import { z } from "zod";
import { loadPlan, refusePlanWrite, requirePlanAsker, withdrawPlan } from "#core/server/utils/payment-plans";

const body = z.object({ orgId: z.string().min(1, "orgId is required") }).strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  await requireMembership(event, orgId);
  const plan = await loadPlan(orgId, String(getRouterParam(event, "id") || ""));
  const userId = String((session.user as { id?: unknown } | undefined)?.id ?? "");
  // A plan whose household is gone has no owner to withdraw it: whoever asked, or an admin (7.3).
  const asker = plan.member ? await requirePlanAsker(event, orgId, plan.unit ?? "", plan.member) : { asOwner: false };
  if (!asker.asOwner && plan.requested_by !== userId && !(await checkAdminAccess(event, orgId)).isAdmin) {
    throw createError({ statusCode: 403, message: "Only the owner, whoever asked, or an administrator can withdraw this." });
  }
  await requireModule(event, orgId, "payments");
  await refusePlanWrite(orgId);
  await withdrawPlan(orgId, plan);
  return { status: "withdrawn" };
});
