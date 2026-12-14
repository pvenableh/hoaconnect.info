/**
 * POST /api/org/money/opening/balances — { orgId, clientKey, importId?, text?,
 * fingerprint } (package 5.2, docs/spec-payments-onboarding.md §3.6, §7).
 *
 * Send to the Board: re-plans the same import or list (preview equals write;
 * 409 `plan_changed` with the new preview when the fingerprint differs), then
 * writes through `writeOpeningBatch` once for the balances brought forward
 * (with their fees part, `<clientKey>:bf`) and once for credits if any
 * (`<clientKey>:pa`). Each batch is ONE `opening` approval; whoever asks
 * cannot decide it (a one-seat board's admin can: Decided 13). Approved, each
 * line posts as 4.11's balance brought forward, due the posting day. Nobody is
 * mailed here; the charge-posted notice goes through the allow-list.
 *
 * A replay of `clientKey` answers the first and finishes one that failed
 * between its lines and its approval.
 */
import { z } from "zod";
import { balancesRead, readBalanceContext, sendBalances } from "#core/server/utils/opening-balances";
import { requireOpeningWrite } from "#core/server/utils/opening";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    clientKey: z.string().min(8).max(80),
    importId: z.string().max(64).nullable().optional(),
    text: z.string().max(200_000, "Paste at most 200 KB at once.").nullable().optional(),
    fingerprint: z.string().min(1).max(64),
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
  return sendBalances(event, r, { clientKey: String(b.clientKey), fingerprint: String(b.fingerprint), importId: b.importId ?? null, text: b.text ?? null });
});
