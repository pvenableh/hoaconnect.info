/**
 * POST /api/org/money/payment-plans/[id]/schedule — { orgId, count, firstDue }
 * (docs/spec-payment-plans.md §5.2). The board changes how many payments, or
 * the first date, of an ask before deciding it: never the total. The open
 * approval closes and the next round opens, which whoever changed it cannot
 * decide.
 *
 * Guards, in order: an admin or a board seat → Payments → QuickBooks → the
 * demo → still asked (409) → the community's limits (422).
 */
import { z } from "zod";
import { loadPlan, refusePlanWrite, reschedulePlan } from "#core/server/utils/payment-plans";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    count: z.number({ message: "Choose how many payments." }).int("Choose how many payments."),
    firstDue: z.string({ message: "Choose the first payment's date." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the first payment's date."),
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
  return reschedulePlan({ orgId: b.orgId, plan, userId: who.userId, count: b.count, firstDue: b.firstDue, origin: await safeRequestOrigin(event).catch(() => null) });
});
