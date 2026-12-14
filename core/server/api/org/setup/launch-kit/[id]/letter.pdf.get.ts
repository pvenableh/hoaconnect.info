/**
 * GET /api/org/setup/launch-kit/[id]/letter.pdf?memberId= — one household's
 * letter, shown in the browser; opening it marks the kit previewed
 * (spec-payments-onboarding §4.6). Whoever may see the kit.
 */
import { drawLetters, householdOf, launchForKit, stampPreviewed } from "#core/server/utils/launch-kit";
import { sendPdf } from "#core/server/utils/money-pdf";

export default defineEventHandler(async (event) => {
  const { ctx, userId } = await launchForKit(event, String(getRouterParam(event, "id") ?? ""), "read");
  const household = householdOf(ctx, String(getQuery(event).memberId ?? ""));
  const pdf = await drawLetters(ctx, [household], { countSends: false });
  await stampPreviewed(ctx.kit!.id, userId, ctx.now);
  return sendPdf(event, pdf, "launch-letter.pdf");
});
