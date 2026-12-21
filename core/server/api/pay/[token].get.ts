/**
 * GET /api/pay/[token] — the bill a pay link shows (docs/spec-pay-link.md
 * §3.1). No session: the link is the only authority (§1 rule 2).
 *
 * Rate limit and verify with no read (`openPayLink`), then the link row with
 * its org's gate (rows 1–6 of §3.4), then the quote's one batch for the row's
 * household (rows 7–10). The answer is `PayLinkBill`, built field by field by
 * `toPayLinkBill`: the unit labels and the bill lines, nothing about the
 * person. It makes no intent and sends nothing: mail scanners fetch GETs. It
 * posts no interest either; the quote and the intent do, as the sheet's do.
 * The open is counted after the answer is built (best-effort). `?preview=1`
 * answers the same with `preview: true` and counts nothing.
 */
import { dayInZone } from "#core/shared/billing/dues-plan";
import { BILLING_TIMEZONE } from "#core/server/utils/dues-setup";
import { countPayLinkOpen, isPreviewRequest, logPayLink, openPayLink, payLinkMode, readLinkContext } from "#core/server/utils/pay-links";
import { payLinkBillOf } from "#core/server/utils/pay-link-bill";
import { inlineQr } from "#core/server/utils/ways-qr";

export default defineEventHandler(async (event) => {
  const now = new Date();
  const link = await openPayLink(event, getRouterParam(event, "token"), "get", now);
  const lc = await readLinkContext(link, { now });
  const config = useRuntimeConfig() as { directus?: { url?: string } };
  const logoUrl = link.org.logoId && config.directus?.url ? `${config.directus.url}/assets/${link.org.logoId}?width=200&format=png&fit=inside&quality=80` : null;
  const bill = payLinkBillOf(link, lc, { today: dayInZone(BILLING_TIMEZONE()), now, logoUrl, livemode: payLinkMode(link) === "live" });
  if (bill.ways) bill.waysQr = await inlineQr(bill.ways, lc.ctx.extra?.waysPayTo ?? []);
  // A board member reading a preview is not the household opening its link.
  if (isPreviewRequest(event)) {
    logPayLink(link.log, "previewed");
    return { ...bill, preview: true };
  }
  await countPayLinkOpen(link, now);
  logPayLink(link.log, "opened");
  return bill;
});
