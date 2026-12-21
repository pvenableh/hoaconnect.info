/**
 * The server's price for an online payment (docs/spec-payments-exact.md §1.1;
 * plan §3 rule 1). Pure, integer cents. The browser sends charge ids and a
 * method; this says what each charge gets, the fee, the total Stripe is asked
 * for, and how the fee splits between the owner, the association and the
 * platform. `POST /api/org/money/quote` shows it; `stripe/paymentintent`
 * charges exactly its total.
 */
import { chargeKindOf, ORDER_RULES, planPayment, type ApplyOrder, type ChargeKind } from "../funds/allocate";
import {
  STRIPE_BANK_BPS,
  STRIPE_BANK_CAP_CENTS,
  STRIPE_CARD_BPS,
  STRIPE_CARD_FIXED_CENTS,
  STRIPE_MIN_CHARGE_CENTS,
  type FeeSettings,
} from "./fee-settings";
import { stateDisallowsFee } from "./surcharge-rules";

export type { FeeSettings } from "./fee-settings";
export type PayMethod = "us_bank_account" | "card";
export type CardFunding = "credit" | "debit" | "prepaid" | "unknown";

/** The version written to intent metadata as `quote_version`. */
/** "2": the owner's bank fee follows Stripe's cost above the flat fee (spec-payout-clarity §8). */
export const QUOTE_VERSION = "2";

/** An open charge of the paying member's, as the route reads it. */
export interface QuoteCharge {
  id: string;
  fundId: string | null;
  remainingCents: number;
  dueDate: string | null;
  requestType: string | null;
  createdAt: string | null;
  /** A balance brought forward's part (`metadata.part`): "fees" ranks and pins like a late fee. */
  part?: string | null;
  title: string;
  /** "quickbooks" → refused (paid in QuickBooks). */
  source: string | null;
}

export interface QuoteInput {
  /** All of the member's open charges: held credit spreads over them as the billing worker will apply it. */
  charges: QuoteCharge[];
  /** The ids the owner ticked. */
  chargeIds: string[];
  /** "Pay a different amount"; null or absent = everything the ticked charges owe. */
  amountCents?: number | null;
  heldCreditCents: number;
  method: PayMethod;
  cardFunding?: CardFunding;
  communityState?: string | null;
  fee: FeeSettings;
  order: ApplyOrder;
  /** Where a charge with no fund lands. */
  operatingFundId?: string | null;
  /** Charges that cannot be paid now (a bank payment on its way): never demanded as pinned. */
  unpayableIds?: ReadonlySet<string>;
}

export interface QuoteLine {
  chargeId: string;
  fundId: string;
  title: string;
  cents: number;
  kind: ChargeKind;
  /** What this line's charge owes after credit, so the screen can say "in full" or "$50.00 of". */
  owesCents: number;
}

export type FeeReason = "owner_pays" | "community_pays" | "card_not_surchargeable" | "state_disallows" | "none";

export interface Quote {
  /** What this payment pays, per charge, in the community's apply order. */
  lines: QuoteLine[];
  /** Held credit that covers the ticked charges first (informational; the billing worker applies it). */
  creditUsedCents: number;
  /** Sum of `lines`. */
  subtotalCents: number;
  /** Charged to the owner on top of the dues (0 when absorbed). */
  feeCents: number;
  /** Stripe's cost the association bears: all of it when absorbed, the gap over the owner's fee otherwise. */
  absorbedFeeCents: number;
  /** subtotal + fee: the only amount Stripe is asked for. */
  totalCents: number;
  stripeCostEstimateCents: number;
  /**
   * The intent's `application_fee_amount`: every owner payment is a direct
   * charge on the connected account (D-1), so the platform keeps what is left
   * of the owner's fee after Stripe's cost (`directChargeApplicationFeeCents`).
   */
  applicationFeeCents: number;
  /** What reaches the association before payout. */
  associationNetCents: number;
  feeReason: FeeReason;
}

export type QuoteErrorCode = "foreign_charge" | "quickbooks_charge" | "nothing_due" | "below_minimum" | "over_balance" | "pinned_missing";

export class QuoteError extends Error {
  constructor(
    readonly code: QuoteErrorCode,
    message: string,
    readonly chargeId?: string,
  ) {
    super(message);
    this.name = "QuoteError";
  }
}

const whole = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);

/** Half-up rounding of `cents × bps / 10000`, exact in integers. */
const bpsOf = (cents: number, bps: number): number => Math.floor((cents * bps + 5000) / 10000);

/** Stripe's estimated cost of collecting `totalCents` (rule 4). The actual cost is read later from the balance transaction. */
export function estimateStripeCostCents(method: PayMethod, totalCents: number): number {
  const t = Math.max(0, Math.round(totalCents));
  if (t === 0) return 0;
  if (method === "us_bank_account") return Math.min(bpsOf(t, STRIPE_BANK_BPS), STRIPE_BANK_CAP_CENTS);
  return bpsOf(t, STRIPE_CARD_BPS) + STRIPE_CARD_FIXED_CENTS;
}

/**
 * The card fee that exactly pays Stripe's cost on the total it is part of:
 * the f with f = cost(subtotal + f). Card rules cap a surcharge at the cost of
 * acceptance (D-F), so the owner's card fee never passes this.
 */
export function cardCostOnTotalCents(subtotalCents: number): number {
  let f = estimateStripeCostCents("card", subtotalCents);
  for (let i = 0; i < 8; i++) {
    const next = estimateStripeCostCents("card", subtotalCents + f);
    if (next === f) break;
    f = next;
  }
  return f;
}

/**
 * Stripe's bank cost on the whole payment, the fee included: the c with
 * c = cost(subtotal + c + over) (docs/spec-payout-clarity.md §8.1). The owner's
 * bank fee is the flat fee or `c + over`, whichever is more, so the
 * association's net is the dues at any amount.
 */
export function bankCostOnTotalCents(subtotalCents: number, overCents = 0): number {
  const over = whole(overCents);
  let c = estimateStripeCostCents("us_bank_account", subtotalCents + over);
  for (let i = 0; i < 8; i++) {
    const next = estimateStripeCostCents("us_bank_account", subtotalCents + c + over);
    if (next === c) break;
    c = next;
  }
  return c;
}

/** The owner's bank fee on `subtotalCents` when the owner pays it (§8.1); 0 when the flat fee is zero. */
export function ownerBankFeeCents(fee: Pick<FeeSettings, "bankFlatCents" | "bankOverCostCents">, subtotalCents: number): number {
  const flat = whole(fee.bankFlatCents);
  if (flat === 0) return 0;
  const over = whole(fee.bankOverCostCents);
  return Math.max(flat, bankCostOnTotalCents(subtotalCents, over) + over);
}

/**
 * Where the owner's bank fee leaves the flat fee, for the words that name it:
 * the least dues it rises on, and the most it reaches (Stripe's cap plus the
 * setting). Null when it never rises (a zero fee, or a flat fee at the cap).
 */
export function bankFeeRise(fee: Pick<FeeSettings, "bankFlatCents" | "bankOverCostCents">): { fromCents: number; upToCents: number } | null {
  const flat = whole(fee.bankFlatCents);
  const upToCents = STRIPE_BANK_CAP_CENTS + whole(fee.bankOverCostCents);
  if (flat === 0 || upToCents <= flat) return null;
  // The fee only grows with the dues: the first dues over the flat fee.
  let lo = 0;
  let hi = 10_000_000;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (ownerBankFeeCents(fee, mid) > flat) hi = mid;
    else lo = mid + 1;
  }
  return { fromCents: lo, upToCents };
}

/**
 * `application_fee_amount` on an autopay **direct** charge (§1.4), where
 * Stripe bills the connected account: the platform keeps only what is left of
 * the owner's fee after Stripe's cost, so the association's net matches a
 * destination charge.
 */
export function directChargeApplicationFeeCents(q: Pick<Quote, "feeCents" | "stripeCostEstimateCents">): number {
  return Math.max(0, q.feeCents - q.stripeCostEstimateCents);
}

/** The association pays this way's fee: it pays them all, or the bank fee under card-only. */
const associationPays = (fee: FeeSettings, method: PayMethod): boolean =>
  fee.payer === "community" || (fee.payer === "owner_card" && method === "us_bank_account");

/** Rule 5 at any amount: this way to pay costs the owner no fee (the community pays, the state bans it, or no fee is set). */
export function feeWaived(fee: FeeSettings, communityState: string | null | undefined, method: PayMethod): boolean {
  if (associationPays(fee, method) || stateDisallowsFee(communityState, method)) return true;
  return method === "us_bank_account" ? whole(fee.bankFlatCents) === 0 : whole(fee.cardPercentBps) === 0;
}

export function quote(input: QuoteInput): Quote {
  const byId = new Map(input.charges.map((c) => [String(c.id), c]));
  const ticked: QuoteCharge[] = [];
  for (const raw of input.chargeIds) {
    const id = String(raw ?? "");
    const c = byId.get(id);
    // Rule 1: the route reads only this member's, this org's, open charges.
    if (!c) throw new QuoteError("foreign_charge", "That charge is not one of yours to pay here.", id);
    if (c.source === "quickbooks") throw new QuoteError("quickbooks_charge", "This charge is paid through QuickBooks, not online.", id);
    if (!ticked.includes(c)) ticked.push(c);
  }
  if (!ticked.length) throw new QuoteError("nothing_due", "Pick at least one charge to pay.");

  // D-61: under an order that pins kinds, those open lines are part of every payment.
  const pinned = new Set<ChargeKind>(ORDER_RULES[input.order].pinned);
  const left = input.charges.find(
    (c) => pinned.has(chargeKindOf(c.requestType, c.part)) && c.source !== "quickbooks" && whole(c.remainingCents) > 0 && !input.unpayableIds?.has(c.id) && !ticked.includes(c),
  );
  if (left) throw new QuoteError("pinned_missing", "Interest and fees are paid first. Close and try again.", left.id);

  // Rule 2: held credit pays first, spread over every open charge in the
  // community's order (as the billing worker will apply it); what is paid fills
  // the ticked charges as the booking does (planPayment, D-60).
  const operating = input.operatingFundId ?? "";
  const tickedIds = ticked.map((c) => c.id);
  const plan = (amountCents: number) =>
    planPayment({ charges: input.charges, chargeIds: tickedIds, amountCents, heldCreditCents: input.heldCreditCents, order: input.order, operatingFundId: operating });
  const covers = plan(0).creditCoverCents;
  const owesById = new Map(ticked.map((c) => [c.id, whole(c.remainingCents) - Math.min(covers.get(c.id) ?? 0, whole(c.remainingCents))]));
  const creditUsedCents = ticked.reduce((s, c) => s + whole(c.remainingCents) - owesById.get(c.id)!, 0);
  const dueCents = ticked.reduce((s, c) => s + owesById.get(c.id)!, 0);
  if (dueCents <= 0) throw new QuoteError("nothing_due", "Your credit covers these charges; nothing to pay.");

  // Rule 3.
  let subtotalCents = dueCents;
  if (input.amountCents != null) {
    const a = input.amountCents;
    if (!Number.isInteger(a) || a < STRIPE_MIN_CHARGE_CENTS) {
      throw new QuoteError("below_minimum", `The least you can pay online is $${(STRIPE_MIN_CHARGE_CENTS / 100).toFixed(2)}.`);
    }
    if (a > dueCents) throw new QuoteError("over_balance", "That is more than these charges owe.");
    subtotalCents = a;
  }

  const lines: QuoteLine[] = plan(subtotalCents).lines.flatMap((l) => {
    const c = l.chargeId ? byId.get(l.chargeId) : undefined;
    if (!c) return [];
    return [{ chargeId: c.id, fundId: l.fundId, title: c.title, cents: l.amountCents, kind: chargeKindOf(c.requestType, c.part), owesCents: owesById.get(c.id) ?? 0 }];
  });

  // Rule 5: the owner's fee, or why there is none.
  const funding: CardFunding = input.cardFunding ?? "unknown";
  let feeCents = 0;
  let feeReason: FeeReason;
  if (associationPays(input.fee, input.method)) feeReason = "community_pays";
  else if (stateDisallowsFee(input.communityState, input.method, funding)) feeReason = "state_disallows";
  else if (input.method === "card" && (funding === "debit" || funding === "prepaid")) feeReason = "card_not_surchargeable";
  else {
    feeCents =
      input.method === "us_bank_account"
        ? ownerBankFeeCents(input.fee, subtotalCents)
        : Math.min(bpsOf(subtotalCents, whole(input.fee.cardPercentBps)), cardCostOnTotalCents(subtotalCents));
    feeReason = feeCents > 0 ? "owner_pays" : "none";
  }

  // Rules 6 and 7.
  const totalCents = subtotalCents + feeCents;
  if (totalCents < STRIPE_MIN_CHARGE_CENTS) {
    throw new QuoteError("below_minimum", `The least you can pay online is $${(STRIPE_MIN_CHARGE_CENTS / 100).toFixed(2)}.`);
  }
  const stripeCostEstimateCents = estimateStripeCostCents(input.method, totalCents);
  const applicationFeeCents = directChargeApplicationFeeCents({ feeCents, stripeCostEstimateCents });
  const absorbedFeeCents = Math.max(0, stripeCostEstimateCents - feeCents);

  return {
    lines,
    creditUsedCents,
    subtotalCents,
    feeCents,
    absorbedFeeCents,
    totalCents,
    stripeCostEstimateCents,
    applicationFeeCents,
    associationNetCents: subtotalCents - absorbedFeeCents,
    feeReason,
  };
}
