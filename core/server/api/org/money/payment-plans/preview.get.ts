/**
 * GET /api/org/money/payment-plans/preview?orgId&unitId&memberId&count&firstDue
 * (docs/spec-payment-plans.md §5.1): the schedule before the ask. Writes
 * nothing; interest the ask would post today is counted as if posted. Why it
 * cannot be asked comes back as `refused` (or `scheduleRefused` for the count
 * or date), so the screen can say it. Readable in the demo.
 *
 * Guards, in order: the owner, their representative, or an admin or board
 * seat for a household → Payments → QuickBooks.
 */
import { z } from "zod";
import { requireNoAccountingLead } from "#core/server/utils/quickbooks";
import { previewPlan, requirePlanAsker } from "#core/server/utils/payment-plans";

const query = z.object({
  orgId: z.string().min(1, "orgId is required"),
  unitId: z.string().min(1, "Pick the home."),
  memberId: z.string().min(1).optional(),
  count: z.coerce.number().int().optional(),
  firstDue: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the first payment's date.").optional(),
});

export default defineEventHandler(async (event) => {
  const parsed = query.safeParse(getQuery(event));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const q = parsed.data;
  const asker = await requirePlanAsker(event, q.orgId, q.unitId, q.memberId);
  await requireModule(event, q.orgId, "payments");
  await requireNoAccountingLead(q.orgId);
  return previewPlan({ orgId: q.orgId, memberId: asker.memberId, unitId: q.unitId, count: q.count, firstDue: q.firstDue, asOwner: asker.asOwner });
});
