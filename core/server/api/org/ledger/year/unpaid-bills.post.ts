/**
 * POST /api/org/ledger/year/unpaid-bills — { orgId, date, none: true } or { orgId, date, bills: [...] }
 *
 * The board's unpaid-bills step at year end (docs/spec-month-close.md §5.1; plan call 10). "None" is recorded at
 * once; bills wait for a second person to approve them and are then booked in the year they belong to.
 */
import { z } from "zod";
import { answerUnpaidBills } from "#core/server/utils/year-close";
import { closeRefusalToHttp, requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";

const bill = z.object({
  category: z.string().min(1),
  fund: z.string().nullable().optional(),
  dollars: z.number().positive().max(100_000_000),
  vendor: z.string().trim().max(120).nullable().optional(),
  vendor_id: z.string().nullable().optional(),
  bill_date: z.string().date(),
  memo: z.string().trim().max(300).nullable().optional(),
  file: z.string().nullable().optional(),
});
const body = z.object({ orgId: z.string().min(1, "orgId is required"), date: z.string().date(), none: z.boolean().optional(), bills: z.array(bill).max(200).optional() }).strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, date, none, bills } = parsed.data;
  const ctx = await requireCloseContext(event, orgId);
  try {
    return await answerUnpaidBills(
      ledgerDirectus(),
      ctx,
      date,
      none ? { kind: "none" } : { kind: "bills", bills: (bills ?? []).map((b) => ({ ...b, category: b.category as string, bill_date: b.bill_date as string, fund: b.fund ?? null, amount_cents: Math.round(b.dollars * 100) })) },
    );
  } catch (e) {
    closeRefusalToHttp(e);
  }
});
