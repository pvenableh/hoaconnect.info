/**
 * POST /api/org/ledger/month/type-balance — { orgId, period, bankAccount, balance?, note? }
 *
 * The checker types the bank statement's closing balance for one account
 * (dollars), and/or keeps an "on the way" item as explained with a short note
 * (docs/spec-month-close.md §2.1, §2.3; package C.2). Needs "Check a month".
 * A signed-off month is not changed; a checked month goes back to open.
 * Behind FUND_LEDGER=1; 404 when the community keeps no ledger.
 */
import { z } from "zod";
import { typeBalance } from "#core/server/utils/month-close";
import { PERIOD, closeRefusalToHttp, requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    period: z.string().regex(PERIOD, "Use a month like 2026-11."),
    bankAccount: z.string().min(1, "Pick the bank account.").uuid("That bank account id is not valid."),
    balance: z.number().finite("Type the closing balance as a number.").nullable().optional(),
    statementFile: z.string().min(1).nullable().optional(),
    note: z.object({ ref: z.string().min(1), text: z.string().trim().max(200, "Keep the note to 200 characters.").nullable().optional() }).nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, period, bankAccount, balance, note, statementFile } = parsed.data;
  const ctx = await requireCloseContext(event, orgId);
  try {
    await typeBalance(ledgerDirectus(), ctx, {
      period,
      bankAccount,
      balanceCents: balance == null ? null : Math.round(balance * 100),
      noteRef: note?.ref ?? null,
      noteText: note?.text ?? null,
      statementFile: statementFile ?? null,
    });
  } catch (e) {
    closeRefusalToHttp(e);
  }
  return { ok: true };
});
