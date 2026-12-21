/** "Who pays the online fee", in dollars on the community's usual bill (spec §6.1). Pure. */
import { ownerBankFeeCents, cardCostOnTotalCents, feeWaived } from "../billing/quote";
import type { FeeSettings } from "../billing/fee-settings";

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
