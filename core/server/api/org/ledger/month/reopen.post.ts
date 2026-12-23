/**
 * POST /api/org/ledger/month/reopen — { orgId, period, step: "ask", reason } | { orgId, period, step: "agree" }
 *
 * Reopen a signed-off month (docs/spec-month-close.md §3.3; package C.2): one
 * person holding "Sign off a month" asks with a reason, a different one agrees;
 * at least one of them sits on the board. Only before the fiscal year closes.
 * Agreeing reopens the month and every later signed-off month, logged in
 * `ledger_periods.reopened`. Behind FUND_LEDGER=1; 404 when no ledger.
 */
import { z } from "zod";
import { agreeReopen, askReopen } from "#core/server/utils/month-close";
import { PERIOD, closeRefusalToHttp, requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";

const body = z.discriminatedUnion("step", [
  z.object({ orgId: z.string().min(1, "orgId is required"), period: z.string().regex(PERIOD, "Use a month like 2026-11."), step: z.literal("ask"), reason: z.string().trim().min(1, "Say why the month needs reopening.").max(500, "Keep the reason to 500 characters.") }).strict(),
  z.object({ orgId: z.string().min(1, "orgId is required"), period: z.string().regex(PERIOD, "Use a month like 2026-11."), step: z.literal("agree") }).strict(),
]);

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const ctx = await requireCloseContext(event, parsed.data.orgId);
  const client = ledgerDirectus();
  try {
    if (parsed.data.step === "ask") {
      await askReopen(client, ctx, parsed.data.period, parsed.data.reason);
      return { period: parsed.data.period, waiting: true };
    }
    return { period: parsed.data.period, reopened: await agreeReopen(client, ctx, parsed.data.period) };
  } catch (e) {
    closeRefusalToHttp(e);
  }
});
