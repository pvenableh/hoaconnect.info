/**
 * Platform defaults for the online payment fee (docs/spec-payments-exact.md
 * §1.1 rule 4, §2; plan §10 item 2). Integer cents and basis points. A null
 * community field means the default here, so changing a default needs no
 * data change.
 */

/**
 * Who pays the fee: the owner on top of dues, the association, or the owner on
 * card only (the association then pays the bank fee)
 * (`hoa_organizations.convenience_fee_payer`).
 */
export type FeePayer = "owner" | "community" | "owner_card";

export interface FeeSettings {
  payer: FeePayer;
  /** Flat fee on a bank (ACH) payment, in cents. */
  bankFlatCents: number;
  /** Percent fee on a credit card, in basis points (300 = 3.00%). */
  cardPercentBps: number;
  /**
   * Cents over Stripe's cost on an owner-paid bank payment (docs/spec-payout-clarity.md
   * §8.1): the fee is the flat fee or Stripe's cost plus this, whichever is more.
   */
  bankOverCostCents: number;
}

/** Bank (ACH): $3.00 flat, whatever the amount. */
export const DEFAULT_BANK_FLAT_CENTS = 300;
/** Credit card: 3%, the card networks' US surcharge cap. Test mode; live surcharging waits on the 30-day notice (rule 8). */
export const DEFAULT_CARD_PERCENT_BPS = 300;
/** Bank (ACH) over Stripe's cost: none. A later pricing decision adds a community field (spec-payout-clarity §9, D-7). */
export const DEFAULT_BANK_OVER_COST_CENTS = 0;

/** Stripe's US price for an ACH debit: 0.8%, capped at $5.00. */
export const STRIPE_BANK_BPS = 80;
export const STRIPE_BANK_CAP_CENTS = 500;
/** Stripe's US price for a card: 2.9% + 30¢. */
export const STRIPE_CARD_BPS = 290;
export const STRIPE_CARD_FIXED_CENTS = 30;

/** Stripe's smallest USD charge. */
export const STRIPE_MIN_CHARGE_CENTS = 50;

export const DEFAULT_FEE_SETTINGS: FeeSettings = {
  payer: "owner",
  bankFlatCents: DEFAULT_BANK_FLAT_CENTS,
  cardPercentBps: DEFAULT_CARD_PERCENT_BPS,
  bankOverCostCents: DEFAULT_BANK_OVER_COST_CENTS,
};

const wholeOr = (v: unknown, fallback: number): number => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : fallback;
};

/**
 * The community's fee settings from its `hoa_organizations` row (§2 fields).
 * Missing, null or malformed values read as the platform default; the fields
 * do not exist until package 1.2's script is applied, so an empty row is the
 * default today.
 */
export function feeSettingsOf(org: {
  convenience_fee_payer?: unknown;
  convenience_fee_bank_cents?: unknown;
  convenience_fee_card_bps?: unknown;
  /** No such field yet (D-7); read here when one is added. */
  convenience_fee_bank_over_cents?: unknown;
} | null | undefined): FeeSettings {
  return {
    payer: org?.convenience_fee_payer === "community" || org?.convenience_fee_payer === "owner_card" ? org.convenience_fee_payer : "owner",
    bankFlatCents: wholeOr(org?.convenience_fee_bank_cents, DEFAULT_BANK_FLAT_CENTS),
    cardPercentBps: wholeOr(org?.convenience_fee_card_bps, DEFAULT_CARD_PERCENT_BPS),
    bankOverCostCents: wholeOr(org?.convenience_fee_bank_over_cents, DEFAULT_BANK_OVER_COST_CENTS),
  };
}
