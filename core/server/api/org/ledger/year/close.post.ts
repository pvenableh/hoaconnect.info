/**
 * POST /api/org/ledger/year/close — { orgId, date, step?: "ready" | "withdraw" | "close" }
 *
 * Close the fiscal year holding `date` (docs/spec-month-close.md §6.1; package C.3). Every month signed off, no
 * adjustment waiting, the unpaid-bills question answered. Two people: `step: "ready"` marks it ready for review (the
 * first person; nothing is written to the books), the default step closes it (a different person, a board member
 * among the two). `step: "withdraw"` takes the mark back; a mark lapses when a year-end entry or the unpaid-bills
 * answer changes after it. Writes the closing entry and the reversals marked for
 * next year. A closed year is never reopened.
 */
import { z } from "zod";
import { closeYear, markYearReady, withdrawYearReady } from "#core/server/utils/year-close";
import { closeRefusalToHttp, requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";

const body = z.object({ orgId: z.string().min(1, "orgId is required"), date: z.string().date(), step: z.enum(["ready", "withdraw", "close"]).optional() }).strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const ctx = await requireCloseContext(event, parsed.data.orgId);
  try {
    return parsed.data.step === "ready" ? await markYearReady(ledgerDirectus(), ctx, parsed.data.date) : parsed.data.step === "withdraw" ? await withdrawYearReady(ledgerDirectus(), ctx, parsed.data.date) : await closeYear(ledgerDirectus(), ctx, parsed.data.date);
  } catch (e) {
    closeRefusalToHttp(e);
  }
});
