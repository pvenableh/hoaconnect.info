/**
 * POST /api/org/money/payment-plans/[id]/end — { orgId, reason, clientKey? }
 * (docs/spec-payment-plans.md §5.4). The board asks to end a running plan
 * early: a `plan` approval the rule decides. Approved, what is unpaid and not
 * yet due is due that day.
 *
 * Guards, in order: an admin or a board seat → Payments → QuickBooks → the
 * demo → a running plan with no end already asked (409).
 */
import { z } from "zod";
import { askPlanEnd, loadPlan, refusePlanWrite } from "#core/server/utils/payment-plans";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    reason: z.string({ message: "Say why." }).trim().min(1, "Say why.").max(1000),
    clientKey: z.string().min(8).max(100).optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const b = parsed.data;
  const who = await requireAdminOrBoardSeat(event, b.orgId);
  await requireModule(event, b.orgId, "payments");
  await refusePlanWrite(b.orgId);
  const plan = await loadPlan(b.orgId, String(getRouterParam(event, "id") || ""));
  return askPlanEnd({ orgId: b.orgId, plan, userId: who.userId, reason: b.reason, clientKey: b.clientKey ?? null, origin: await safeRequestOrigin(event).catch(() => null) });
});
