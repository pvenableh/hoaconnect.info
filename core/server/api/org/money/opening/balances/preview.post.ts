/**
 * POST /api/org/money/opening/balances/preview — { orgId, importId? , text? }
 * (package 5.2, docs/spec-payments-onboarding.md §3.4, §7).
 *
 * Plans "Balances on your first day" from an import's stored balance lines
 * (`setup_imports.balances`, 5.1) or a pasted list (home, fund, owed, fees,
 * note): each home's owner on the start date, each line netted against what
 * the home already has brought forward in that fund from any source (§3.3).
 * Stores nothing. The answer's `fingerprint` is what the write compares.
 *
 * Who: admin or the Treasurer (money:bill); payments or funds; not while
 * QuickBooks leads; not the demo; the books open (409).
 */
import { z } from "zod";
import { balancesRead, planOf, previewAnswer, readBalanceContext, sourceOf } from "#core/server/utils/opening-balances";
import { requireOpeningWrite } from "#core/server/utils/opening";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    importId: z.string().max(64).nullable().optional(),
    text: z.string().max(200_000, "Paste at most 200 KB at once.").nullable().optional(),
  })
  .strict()
  .refine((b) => !!b.importId || !!b.text?.trim(), { message: "Paste the list, or choose an import." });

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the list." });
  const b = parsed.data;
  const ctx = await readBalanceContext(b.orgId);
  // Admin or the Treasurer → payments or funds → QuickBooks → demo; then the books open (409).
  const r = balancesRead(ctx, await requireOpeningWrite(event, ctx));
  const source = sourceOf(r, b);
  return previewAnswer(r, source, await planOf(r, source));
});
