/**
 * POST /api/org/ledger/month/check — { orgId, period }
 *
 * Mark a month checked (docs/spec-month-close.md §3.1; package C.2): every bank
 * account agrees, the books check R-L1 to R-L9 passes, the month is over and the
 * month before is signed off. Needs "Check a month". Behind FUND_LEDGER=1; 404
 * when the community keeps no ledger. Refusals are plain words.
 */
import { z } from "zod";
import { loadMonthCheck } from "#core/server/utils/month-check";
import { checkLedgerFor } from "#core/server/utils/ledger-writer";
import { markChecked } from "#core/server/utils/month-close";
import { PERIOD, closeRefusalToHttp, requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";

const body = z.object({ orgId: z.string().min(1, "orgId is required"), period: z.string().regex(PERIOD, "Use a month like 2026-11.") }).strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, period } = parsed.data;
  const ctx = await requireCloseContext(event, orgId);
  const client = ledgerDirectus();
  const view = await loadMonthCheck(client, orgId, period);
  if (!view) throw createError({ statusCode: 404, message: "This community does not keep its books here." });
  const books = (await checkLedgerFor(client, orgId)) ?? [];
  try {
    await markChecked(client, ctx, period, view, books);
  } catch (e) {
    closeRefusalToHttp(e);
  }
  return { period, state: "checked" as const };
});
