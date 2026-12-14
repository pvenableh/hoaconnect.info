/**
 * GET /api/org/setup/launch-kit/[id]/letters.pdf?part= — every letter in one
 * file, in home order, 500 households a part; the file is also kept in
 * Records › Launch (spec-payments-onboarding §4.5). Admin or the Treasurer.
 * Printing sends no email.
 */
import { drawLetters, launchForKit, storeLetters, LETTERS_PER_PART } from "#core/server/utils/launch-kit";
import { sendPdf } from "#core/server/utils/money-pdf";

export default defineEventHandler(async (event) => {
  const { ctx, userId } = await launchForKit(event, String(getRouterParam(event, "id") ?? ""), "write");
  const part = Math.max(1, Math.floor(Number(getQuery(event).part ?? 1)) || 1);
  const households = ctx.plan.households.slice((part - 1) * LETTERS_PER_PART, part * LETTERS_PER_PART);
  if (!households.length) throw createError({ statusCode: 404, message: "There are no letters in that part." });
  const pdf = await drawLetters(ctx, households);
  const filename = `launch-letters-${ctx.today}${ctx.plan.households.length > LETTERS_PER_PART ? `-part-${part}` : ""}.pdf`;
  await storeLetters(ctx, userId, pdf, filename);
  return sendPdf(event, pdf, filename);
});
