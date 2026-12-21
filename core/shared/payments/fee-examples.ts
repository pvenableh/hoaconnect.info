/** "Who pays the online fee", in dollars on the community's usual bill (spec §6.1). Pure. */
import { ownerBankFeeCents, cardCostOnTotalCents, feeWaived } from "../billing/quote";
import type { FeeSettings } from "../billing/fee-settings";
import { dollars } from "./ways";

export const SAMPLE_BILL_CENTS = 35_000;

export interface FeeExamples {
  billCents: number;
  /** What the owner would pay on top, when the owner pays. */
  bankCents: number;
  cardCents: number;
}

export function feeExamplesOf(fee: FeeSettings, usualDues: unknown, state: string | null | undefined): FeeExamples {
  const usual = Math.round(Number(usualDues) * 100);
  const billCents = Number.isFinite(usual) && usual > 0 ? usual : SAMPLE_BILL_CENTS;
  const asOwner: FeeSettings = { ...fee, payer: "owner" };
  return {
    billCents,
    bankCents: feeWaived(asOwner, state, "us_bank_account") ? 0 : ownerBankFeeCents(asOwner, billCents),
    cardCents: feeWaived(asOwner, state, "card") ? 0 : Math.min(Math.round((billCents * fee.cardPercentBps) / 10_000), cardCostOnTotalCents(billCents)),
  };
}

const COMMUNITY_PAYS = "Your community pays the fee";
const onBill = (e: FeeExamples) => `on a ${dollars(e.billCents)} bill`;

/**
 * What "The owner pays" means in dollars. Florida bars the card fee, so there the
 * community covers it: that is said, never "$0.00 by card".
 */
export function ownerPaysWords(e: FeeExamples): string {
  if (!e.bankCents && !e.cardCents) return `${COMMUNITY_PAYS}: none is set for owners.`;
  const parts = [e.bankCents ? `${dollars(e.bankCents)} by bank` : "", e.cardCents ? `${dollars(e.cardCents)} by card` : ""].filter(Boolean);
  const rest = !e.cardCents ? " Your community pays the card fee." : !e.bankCents ? " Your community pays the bank fee." : "";
  return `O${onBill(e).slice(1)}: ${parts.join(", ")}, added to what they pay.${rest}`;
}

/** The online method's fee line, for whoever pays it now. */
export function onlineFeeLine(e: FeeExamples, payer: string): string {
  const bank = payer === "owner" ? e.bankCents : 0;
  const card = payer === "community" ? 0 : e.cardCents;
  if (!bank && !card) return COMMUNITY_PAYS;
  return `Owners pay ${[bank ? `${dollars(bank)} by bank` : "", card ? `${dollars(card)} by card` : ""].filter(Boolean).join(", ")} ${onBill(e)}`;
}
