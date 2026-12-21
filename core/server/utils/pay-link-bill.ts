/**
 * The household's bill as a pay link shows it (docs/spec-pay-link.md §3.1):
 * the open charges grouped by `billsOf`, priced bank and card with everything
 * due ticked. Shared by `GET /api/pay/[token]` and its tests.
 */
import { billsOf, type BillBook, type BillCharge } from "#core/shared/billing/bills";
import { planLineOf } from "#core/shared/billing/payment-plan";
import { creditCoverage, chargePartOf } from "#core/shared/funds/allocate";
import { cents } from "#core/shared/money/charge-corrections";
import { cardPausedFor, payLinkBalance, toPayLinkBill, type PayLinkBill } from "#core/shared/billing/pay-link";
import { feeWaived, type PayMethod, type Quote } from "#core/shared/billing/quote";
import { priceOrRefuse } from "#core/server/utils/pay-quote";
import { householdWays } from "#core/shared/payments/household";
import type { LinkContext, OpenPayLink } from "#core/server/utils/pay-links";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** The open charges as the bills read them, with what held credit covers of each. */
export function linkBook(lc: LinkContext, today: string): { book: BillBook; fundOf: Map<string, string> } {
  const { ctx } = lc;
  const rows = (ctx.extra?.charges ?? []) as any[];
  const covers = ctx.heldCreditCents > 0 ? creditCoverage(ctx.heldCreditCents, ctx.charges, ctx.order) : new Map<string, number>();
  const operatingName = (ctx.operatingFundId && lc.fundNames.get(ctx.operatingFundId)) || "Operating";
  const fundOf = new Map<string, string>();
  const charges: BillCharge[] = rows.map((c) => {
    const id = String(c.id);
    const fundId = idOf(c.fund);
    const fundName = (fundId && lc.fundNames.get(fundId)) || operatingName;
    fundOf.set(id, fundName);
    const unitId = idOf(c.unit);
    const amount = cents(c.amount);
    const part = chargePartOf(c.metadata);
    return {
      id,
      title: String(c.title ?? ""),
      requestType: c.request_type ?? null,
      balancePart: c.request_type === "balance_forward" ? (part === "fees" ? "fees" : "assessments") : null,
      fundId,
      fundName,
      unitId,
      unitLabel: unitId ? (lc.unitLabels.get(unitId) ?? "Unit") : null,
      dueDate: c.due_date ?? null,
      remainingCents: Math.max(0, amount - cents(c.amount_paid)),
      creditCoversCents: covers.get(id) ?? 0,
      status: String(c.status ?? ""),
      payable: c.source !== "quickbooks",
      onItsWay: ctx.onTheirWay?.has(id) === true,
      parentId: c.source_id ?? null,
      amountCents: amount,
      // A plan's payment reads "Payment plan 2 of 6", a bill like any other (spec-payment-plans §8.1).
      plan: c.source === "plan" && c.source_id && planLineOf(c.metadata) ? { id: String(c.source_id), n: planLineOf(c.metadata)!.n, of: planLineOf(c.metadata)!.of } : null,
    };
  });
  const home = lc.units.find((u) => u.home) ?? null;
  const book = billsOf(charges, { today, payerKey: "self", order: ctx.order, creditCents: ctx.heldCreditCents, home: home ? { id: home.id, label: home.label } : null });
  return { book, fundOf };
}

/** The household's ways to pay from the link's one batch; no online section, this page is the online way. */
function linkWays(link: OpenPayLink, lc: LinkContext, today: string) {
  const extra = lc.ctx.extra as Record<string, any[]> | undefined;
  const org = extra?.waysOrg?.[0];
  if (!org) return undefined;
  const { ctx } = lc;
  return householdWays(
    {
      org,
      payTo: extra!.waysPayTo ?? [],
      funds: extra!.waysFunds ?? [],
      charges: extra!.charges ?? [],
      onTheirWay: ctx.onTheirWay,
      covers: ctx.heldCreditCents > 0 ? creditCoverage(ctx.heldCreditCents, ctx.charges, ctx.order) : undefined,
      order: ctx.order,
      units: lc.units,
      notices: extra!.waysNotices ?? [],
      balances: extra!.waysBalances ?? [],
    },
    { today, billUrl: `/${link.org.slug}/payments`, onlineUrl: null },
  );
}

/** The ticked charges priced with one method; null when nothing is ticked or the quote refuses. */
function priceTicked(lc: LinkContext, chargeIds: string[], method: PayMethod): Quote | null {
  if (!chargeIds.length) return null;
  try {
    return priceOrRefuse(lc.ctx, { chargeIds, method });
  } catch {
    return null;
  }
}

/** No fee for this way to pay: the priced quote says so, or with nothing to price, the fee rules at any amount. */
const feeFreeOf = (lc: LinkContext, priced: Quote | null, method: PayMethod): boolean =>
  priced ? priced.feeCents === 0 : feeWaived(lc.ctx.fee, lc.ctx.state, method);

export function payLinkBillOf(link: OpenPayLink, lc: LinkContext, opts: { today: string; now: Date; logoUrl: string | null; livemode: boolean }): PayLinkBill {
  const { book, fundOf } = linkBook(lc, opts.today);
  const ticked = new Set(book.defaultTicked);
  const all = book.groups.flatMap((g) => g.bills);
  const dueIds = all.filter((b) => b.pinned || ticked.has(b.key)).flatMap((b) => b.chargeIds);
  // Nothing due: the quotes price the next bill that can be paid early, so the
  // page can still say which way to pay has no fee (a fee-free method is free at any amount).
  const next = dueIds.length ? null : all.filter((b) => b.state === "upcoming" && b.chargeIds.length).sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"))[0];
  const chargeIds = dueIds.length ? dueIds : (next?.chargeIds ?? []);
  const { ctx } = lc;
  const quotes = { us_bank_account: priceTicked(lc, chargeIds, "us_bank_account"), card: priceTicked(lc, chargeIds, "card") };
  return toPayLinkBill({
    ways: linkWays(link, lc, opts.today),
    community: { name: link.org.name, logoUrl: opts.logoUrl, accent: link.org.accent, slug: link.org.slug },
    testMode: link.org.testMode,
    units: lc.units.map((u) => u.label),
    book,
    fundNames: fundOf,
    balance: payLinkBalance(ctx.charges, ctx.onTheirWay ?? new Set(), ctx.heldCreditCents),
    quotes,
    feeFree: { us_bank_account: feeFreeOf(lc, quotes.us_bank_account, "us_bank_account"), card: feeFreeOf(lc, quotes.card, "card") },
    cardPercentBps: ctx.fee.cardPercentBps,
    cardPaused: cardPausedFor(link.row.card_failures, opts.now),
    otherWays: ctx.paymentInstructions ?? null,
    connectAccountId: ctx.connectAccountId!,
    livemode: opts.livemode,
    receiptOnFile: link.member.emailOnFile,
    hasAccount: link.member.hasUser,
    expiresAt: new Date(link.exp * 1000).toISOString(),
  });
}
