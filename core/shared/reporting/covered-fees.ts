/**
 * Online payment fees as spending (docs/spec-payout-clarity.md §6, package
 * 2.1). What Stripe and the platform took from a payment beyond the fee the
 * owner paid is money the community spent: it shows under "Bank and
 * processing fees" (`bank_fees`) with no one typing anything.
 *
 *   covered(p) = max(0, stripe_fee + platform_fee − feeKept(p))
 *
 * Derived, never stored: no code writes an expense from Stripe (§6.3), so
 * this is the only way Stripe's fees enter spending. `absorbed_fee` (the
 * quote's estimate) is not used; a payment with no `stripe_fee` yet is left
 * out until the webhook, the routed job or the script fills it.
 *
 * Pure, integer cents inside; the entries carry dollars as the ledger does.
 */
import { localIsoDate, orgTimeZone } from "../org-timezone";
import { countsAsHeld, type HeldTransaction } from "../billing/stripe-held";
import { heldByPayment } from "../money/books-check";
import type { LedgerEntry } from "./ledger";

export const COVERED_FEE_CATEGORY = "bank_fees";
export const COVERED_FEE_TITLE = "Online payment fees";

/** A counted online payment with the fields `covered(p)` reads. */
export interface CoveredFeeTransaction extends HeldTransaction {
  convenience_fee?: unknown;
  fee_refunded?: unknown;
}

/** One payment's covered fee as a money-out entry; `coveredFee` marks it derived (no expense row behind it). */
export interface CoveredFeeEntry extends LedgerEntry {
  coveredFee: { paymentId: string };
}

/** The fields the Finances read takes for each payment (§2.2's test plus the fee split). */
export const COVERED_FEE_TX_FIELDS = [
  "id", "status", "method", "amount", "net_amount", "convenience_fee", "fee_refunded", "stripe_fee", "platform_fee",
  "stripe_payment_intent_id", "stripe_charge_id", "qbo_id", "date_created",
] as const;

/**
 * The one read of counted online payments with Stripe's fee known (§2.2):
 * Finances (`financeRowSpecs`), fund balances (`readFundRows`) and the search
 * answer all take it, so every reader derives the same covered fees.
 * `countsAsHeld` makes the last cut. `organization.timezone` rides along so a
 * reader without the community row still dates each fee on the payment's day.
 */
export function coveredFeeTxSpec(orgId: string) {
  return {
    collection: "payment_transactions",
    filter: {
      organization: { _eq: orgId },
      _or: [{ method: { _null: true } }, { method: { _eq: "online" } }],
      status: { _in: ["succeeded", "refunded", "failed"] },
      stripe_payment_intent_id: { _starts_with: "pi_" },
      stripe_fee: { _nnull: true },
    },
    fields: [...COVERED_FEE_TX_FIELDS, "organization.timezone"],
    limit: -1,
  };
}

const centsOf = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : 0;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const set = (v: unknown) => v != null && v !== "";

/** covered(p) in cents, or null when the payment does not count or Stripe's fee is not known yet. */
export function coveredFeeCents(t: CoveredFeeTransaction): number | null {
  if (!countsAsHeld(t) || !set(t.stripe_fee)) return null;
  const { feeKeptCents } = heldByPayment(t as never);
  return Math.max(0, centsOf(t.stripe_fee) + centsOf(t.platform_fee) - feeKeptCents);
}

/**
 * Each counted payment's covered fee, as Finances reads money out: Operating's,
 * `bank_fees`, dated the payment's day in the community's time zone (D-5).
 * A payment that covered nothing makes no entry.
 */
export function coveredFeeEntries(
  transactions: readonly CoveredFeeTransaction[],
  opts: { operatingFundId: string | null; timeZone: string }
): CoveredFeeEntry[] {
  const out: CoveredFeeEntry[] = [];
  for (const t of transactions) {
    const c = coveredFeeCents(t);
    if (!c) continue;
    const at = Date.parse(String(t.date_created ?? ""));
    if (!Number.isFinite(at)) continue;
    out.push({
      date: localIsoDate(opts.timeZone, new Date(at)),
      direction: "out",
      amount: c / 100,
      category: COVERED_FEE_CATEGORY,
      label: COVERED_FEE_TITLE,
      fund: opts.operatingFundId,
      coveredFee: { paymentId: String(t.id) },
    });
  }
  return out;
}


/**
 * Covered fees from rows read by `coveredFeeTxSpec`, dated in the community's
 * time zone (from the row's `organization.timezone`). The fund is left null:
 * a null fund reads as Operating everywhere (`fundBalances`, `entriesForFund`).
 */
export function coveredFeesFromRows(rows: readonly any[] | null | undefined): CoveredFeeEntry[] {
  const list = (rows ?? []) as Array<CoveredFeeTransaction & { organization?: { timezone?: string | null } | string | null }>;
  const tz = list.find((r) => r.organization && typeof r.organization === "object")?.organization as { timezone?: string | null } | undefined;
  return coveredFeeEntries(list, { operatingFundId: null, timeZone: orgTimeZone(tz) });
}
