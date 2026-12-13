/**
 * What a pay link's body may not ask for (docs/spec-pay-link.md §3.3, D-109,
 * D-110). Shared by the link's quote and intent routes.
 */
import { linkAmountFloorCents } from "#core/shared/billing/pay-link";
import { usd } from "#core/shared/money/owner-balance";
import type { LinkContext, PayLinkLog } from "#core/server/utils/pay-links";

const refuse400 = (reason: string, message: string): never => {
  throw createError({ statusCode: 400, statusMessage: message, message, data: { reason } });
};

/**
 * No pay ahead (400 `ahead_not_on_link`), no saved method and nothing saved
 * (400 `not_on_link`): those need an account. Checked before the strict
 * schema, so the page can say why.
 */
export function linkBodyRefusals(raw: unknown, log: PayLinkLog): void {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (b.aheadMonths != null) {
    console.info("[pay-link]", { route: log.route, outcome: "refused", reason: "ahead_not_on_link", ip: log.ip });
    refuse400("ahead_not_on_link", "Paying ahead needs an account. Sign in to pay ahead.");
  }
  if (b.savedMethodId != null || b.saveMethod != null || b.saveCard != null) {
    console.info("[pay-link]", { route: log.route, outcome: "refused", reason: "not_on_link", ip: log.ip });
    refuse400("not_on_link", "Saved payment methods need an account. Sign in to use one.");
  }
}

/**
 * A different amount from a link has a floor (D-110): $10.00, or the smallest
 * ticked line when that is more, capped at what the ticked lines owe.
 */
export function checkLinkAmount(lc: LinkContext, chargeIds: string[], amountCents: number | null | undefined, log: PayLinkLog): void {
  if (amountCents == null) return;
  const ticked = new Set(chargeIds);
  const lines = lc.ctx.charges.filter((c) => ticked.has(c.id)).map((c) => c.remainingCents);
  const floor = linkAmountFloorCents(lines, lines.reduce((s, c) => s + c, 0));
  if (amountCents < floor) {
    console.info("[pay-link]", { route: log.route, outcome: "refused", reason: "amount_too_small", linkId: log.linkId ?? null, ip: log.ip });
    refuse400("amount_too_small", `Pay at least ${usd(floor)} from a link.`);
  }
}
