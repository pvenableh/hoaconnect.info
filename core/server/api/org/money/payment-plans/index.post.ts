/**
 * POST /api/org/money/payment-plans — { orgId, memberId?, unitId, count,
 * firstDue, autopay, note?, clientKey } (docs/spec-payment-plans.md §5.1).
 *
 * Asks the board for a payment plan on the home's past-due charges: the owner
 * for themselves (or their representative), an admin or a board seat on their
 * behalf. Writes the plan (`asked`) and a `plan` approval; nothing owed
 * changes until the rule approves it, and the covered charges are held from
 * late fees and interest meanwhile. A replay of `clientKey` answers the first.
 *
 * Guards, in order: who may ask → Payments → QuickBooks → the demo. Then 403
 * (owners may not ask here), 409 (a plan is already open, or the board is
 * deciding a waiver or move), 422 (nothing past due, the count or date).
 */
import { z } from "zod";
import { askPlan, refusePlanWrite, requirePlanAsker } from "#core/server/utils/payment-plans";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    memberId: z.string().min(1).nullable().optional(),
    unitId: z.string().min(1, "Pick the home."),
    count: z.number({ message: "Choose how many payments." }).int("Choose how many payments."),
    firstDue: z.string({ message: "Choose the first payment's date." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the first payment's date."),
    autopay: z.boolean().optional(),
    note: z.string().trim().max(1000).nullable().optional(),
    clientKey: z.string().min(8).max(100),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const b = parsed.data;
  const asker = await requirePlanAsker(event, b.orgId, b.unitId, b.memberId);
  await requireModule(event, b.orgId, "payments");
  await refusePlanWrite(b.orgId);
  return askPlan({
    orgId: b.orgId,
    asker,
    unitId: b.unitId,
    count: b.count,
    firstDue: b.firstDue,
    autopay: b.autopay === true,
    note: b.note?.trim() || null,
    clientKey: b.clientKey,
    origin: await safeRequestOrigin(event).catch(() => null),
  });
});
