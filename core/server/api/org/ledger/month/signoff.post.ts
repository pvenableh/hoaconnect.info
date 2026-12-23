/**
 * POST /api/org/ledger/month/signoff — { orgId, period, confirmed? }
 *
 * Sign a checked month off (docs/spec-month-close.md §3.1, §3.2; package C.2):
 * a second person, never the checker; when only two people hold the check and
 * sign-off grants, a board member. Freezes each account's bank check and locks
 * the month. A signer who recorded or paid an expense that month gets a 409 with
 * `data.warning` and signs with `confirmed: true`. Needs "Sign off a month".
 * Behind FUND_LEDGER=1; 404 when the community keeps no ledger.
 */
import { z } from "zod";
import { loadMonthCheck } from "#core/server/utils/month-check";
import { signOff } from "#core/server/utils/month-close";
import { PERIOD, closeRefusalToHttp, requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";

const body = z
  .object({ orgId: z.string().min(1, "orgId is required"), period: z.string().regex(PERIOD, "Use a month like 2026-11."), confirmed: z.boolean().optional() })
  .strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, period, confirmed } = parsed.data;
  const ctx = await requireCloseContext(event, orgId);
  const client = ledgerDirectus();
  const view = await loadMonthCheck(client, orgId, period);
  if (!view) throw createError({ statusCode: 404, message: "This community does not keep its books here." });
  try {
    const out = await signOff(client, ctx, period, view, { confirmed });
    return { period, state: "signed_off" as const, ...out };
  } catch (e) {
    closeRefusalToHttp(e);
  }
});
