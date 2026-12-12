/** The fee of one way to pay by autopay, in the pay sheet's words (spec-payments-owner §3.5). */
import { quote, type CardFunding, type FeeSettings } from "./quote";

export function autopayFeeWords(
  type: "card" | "us_bank_account",
  funding: CardFunding | undefined,
  ctx: { fee: FeeSettings; communityState: string | null },
): string {
  // Priced on a round $100: the fee is flat by bank and a percentage by card.
  const q = quote({
    charges: [{ id: "x", fundId: null, remainingCents: 10_000, dueDate: null, requestType: "monthly_dues", createdAt: null, title: "", source: null }],
    chargeIds: ["x"],
    heldCreditCents: 0,
    method: type,
    cardFunding: funding ?? "unknown",
    communityState: ctx.communityState,
    fee: ctx.fee,
    order: "due_date_then_type",
    operatingFundId: null,
  });
  if (q.feeCents <= 0) return (funding === "debit" || funding === "prepaid") && q.feeReason !== "community_pays" ? "No fee on this card" : "No fee";
  const money = `$${(q.feeCents / 100).toFixed(2)}`;
  return type === "card" ? `${q.feeCents / 100}% fee` : `${money} fee`;
}
