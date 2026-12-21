/**
 * What online payment fees cost the association in a year
 * (docs/spec-payout-clarity.md §7.1): the budget's "Bank and processing fees"
 * line (§7.2) and the price beside "Who pays the processing fee" (§7.3).
 * Each installment is priced by `quote()` for each way to pay; a community
 * with a year of online payments is answered from what it really covered.
 *
 * Pure, integer cents throughout.
 */
import { coveredFeeCents, type CoveredFeeTransaction } from "../reporting/covered-fees";
import { cadenceOf, type Cadence, type ScheduleLike } from "./engine";
import type { FeeSettings } from "./fee-settings";
import { quote, type CardFunding, type PayMethod } from "./quote";
import { splitOf, unitAmounts, type SplitUnit } from "./split";
import { countsAsHeld } from "./stripe-held";

export interface PayMix {
  /** Shares of payments, summing to 1. */
  bank: number;
  credit: number;
  debit: number;
  offline: number;
}

/** With fewer online payments than this, how owners pay is assumed (D-6). */
export const MIX_MIN_ONLINE = 10;
export const DEFAULT_PAY_MIX: PayMix = { bank: 0.5, credit: 0.2, debit: 0.1, offline: 0.2 };

export interface Installment {
  /** What one home pays at a time. */
  cents: number;
  /** How many times a year. */
  perYear: number;
}

export type EstimateBasis = "history" | "schedule" | "assumed";

export interface FeeEstimate {
  /** Cents a year the association pays when it pays the fee. */
  communityPays: number;
  /** Cents a year the association still covers when owners pay it. */
  ownerPays: number;
  /** A year of dues, in cents. */
  duesYear: number;
  basis: EstimateBasis;
}

export function feeEstimate(input: {
  fee: FeeSettings;
  communityState: string | null;
  installments: ReadonlyArray<Installment>;
  mix: PayMix;
  /** `mix` is DEFAULT_PAY_MIX because there is too little history to read one. */
  assumedMix?: boolean;
  /** What the association covered (§6); it counts once it spans twelve months. */
  trailing?: { coveredCents: number; months: number };
}): FeeEstimate {
  const { mix, communityState } = input;
  const ways: Array<{ share: number; method: PayMethod; cardFunding?: CardFunding }> = [
    { share: mix.bank, method: "us_bank_account" },
    { share: mix.credit, method: "card", cardFunding: "credit" },
    { share: mix.debit, method: "card", cardFunding: "debit" },
  ];
  let duesYear = 0;
  const year = { community: 0, owner: 0 };
  // Most homes owe the same amount: price each amount once.
  const priced = new Map<number, { community: number; owner: number }>();
  for (const i of input.installments) {
    if (!(i.cents > 0) || !(i.perYear > 0)) continue;
    duesYear += i.cents * i.perYear;
    let one = priced.get(i.cents);
    if (!one) {
      one = { community: 0, owner: 0 };
      for (const payer of ["community", "owner"] as const) {
        for (const w of ways) {
          if (!(w.share > 0)) continue;
          one[payer] += w.share * absorbedCents(i.cents, w, { ...input.fee, payer }, communityState);
        }
      }
      priced.set(i.cents, one);
    }
    year.community += one.community * i.perYear;
    year.owner += one.owner * i.perYear;
  }
  const out: FeeEstimate = {
    communityPays: Math.round(year.community),
    ownerPays: Math.round(year.owner),
    duesYear,
    basis: input.assumedMix ? "assumed" : "schedule",
  };
  if (input.trailing && input.trailing.months >= 12) {
    out[input.fee.payer === "community" ? "communityPays" : "ownerPays"] = input.trailing.coveredCents;
    out.basis = "history";
  }
  return out;
}

/** Stripe's cost the association bears on one payment of `cents`; nothing under Stripe's smallest charge. */
function absorbedCents(cents: number, way: { method: PayMethod; cardFunding?: CardFunding }, fee: FeeSettings, communityState: string | null): number {
  try {
    return quote({
      charges: [{ id: "dues", fundId: "operating", remainingCents: cents, dueDate: null, requestType: "dues", createdAt: null, title: "Dues", source: null }],
      chargeIds: ["dues"],
      heldCreditCents: 0,
      method: way.method,
      cardFunding: way.cardFunding,
      communityState,
      fee,
      order: "due_date_then_type",
      operatingFundId: "operating",
    }).absorbedFeeCents;
  } catch {
    return 0;
  }
}

/** The figure for whoever pays now, in cents. */
export const currentPayerCents = (e: FeeEstimate, fee: Pick<FeeSettings, "payer">): number => (fee.payer === "community" ? e.communityPays : e.ownerPays);

/** Budget lines are whole dollars, rounded up (§7.2). */
export const wholeDollarsUp = (cents: number): number => Math.ceil(cents / 100);

/** The budget line's sentence (§7.2). */
export function feeEstimateSentence(dollars: number, basis: EstimateBasis): string {
  const about = `About $${dollars.toLocaleString("en-US")} a year`;
  if (basis === "history") return `${about}: what the association covered in online payment fees over the last twelve months.`;
  if (basis === "schedule") return `${about}: estimated from your dues and how owners pay now.`;
  return `${about}: estimated from your dues, assuming most owners pay by bank.`;
}

// ── From a community's rows ──────────────────────────────────────────────────

const toCents = (v: unknown) => Math.round((Number(v) || 0) * 100);
const MONTHS: Record<Cadence, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };

export interface EstimateUnit {
  id: string;
  duesRateCents: number | null;
  weight: number | null;
}

/**
 * One installment per home per dues charge: the active schedules, a group of
 * per-fund schedules counted as the one payment an owner makes.
 */
export function duesInstallments(schedules: ReadonlyArray<ScheduleLike & { member?: unknown }>, units: ReadonlyArray<EstimateUnit>, today: string): Installment[] {
  const live = schedules.filter((s) => (!s.status || s.status === "active") && !(s.end_date && s.end_date.slice(0, 10) < today));
  const groups = new Map<string, typeof live>();
  for (const s of live) {
    const key = s.schedule_group || s.id;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const out: Installment[] = [];
  for (const rows of groups.values()) {
    const first = rows[0]!;
    const months = MONTHS[cadenceOf(first)];
    const parts = first.bill_monthly === true ? months : 1;
    const perYear = (12 / months) * parts;
    const perHome = new Map<string, number>();
    for (const s of rows) {
      const split = splitOf(s);
      // As the engine reads it: an old per_unit_rate row billed its own amount.
      const method = split.legacy && split.method === "unit_rate" ? "equal" : split.method;
      const cents = toCents(s.amount);
      if (s.member) {
        perHome.set("member", (perHome.get("member") ?? 0) + cents);
        continue;
      }
      const only = Array.isArray(s.audience?.units) ? new Set(s.audience!.units as string[]) : null;
      const billed: SplitUnit[] = units
        .filter((u) => !only || only.has(u.id))
        .map((u) => ({ unitId: u.id, label: u.id, duesRateCents: u.duesRateCents, weight: u.weight, links: [{ member: u.id, unit: u.id }] }));
      const res = unitAmounts(method, cents, billed, months);
      if ("refused" in res) continue;
      // A unit-rate group splits each home's rate across funds: the rows together are the rate once.
      for (const [id, c] of res.amounts) perHome.set(id, method === "unit_rate" ? c : (perHome.get(id) ?? 0) + c);
    }
    for (const c of perHome.values()) out.push({ cents: Math.round(c / parts), perYear });
  }
  return out;
}

export interface MixTransaction extends CoveredFeeTransaction {
  stripe_payment_method?: string | null;
  metadata?: unknown;
}

/** A debit or prepaid card, from what the payment recorded. */
function debitCard(t: MixTransaction, fee: FeeSettings): boolean {
  const md = (t.metadata && typeof t.metadata === "object" ? t.metadata : {}) as Record<string, unknown>;
  if (md.card_funding === "debit" || md.card_funding === "prepaid" || md.fee_on_debit === "1") return true;
  // Where owners pay a card fee, a card payment that carried none was debit or prepaid.
  return fee.payer !== "community" && fee.cardPercentBps > 0 && md.quote_version != null && toCents(t.convenience_fee) === 0;
}

/** How owners paid over `rows` (twelve months of them), or the assumed mix. */
export function payMixOf(rows: ReadonlyArray<MixTransaction>, fee: FeeSettings): { mix: PayMix; assumed: boolean } {
  const n = { bank: 0, credit: 0, debit: 0, offline: 0 };
  for (const t of rows) {
    if (t.method && t.method !== "online") {
      if (t.status === "succeeded" && !t.qbo_id) n.offline++;
    } else if (countsAsHeld(t)) {
      if (t.stripe_payment_method === "us_bank_account") n.bank++;
      else n[debitCard(t, fee) ? "debit" : "credit"]++;
    }
  }
  const online = n.bank + n.credit + n.debit;
  if (online < MIX_MIN_ONLINE) return { mix: DEFAULT_PAY_MIX, assumed: true };
  const all = online + n.offline;
  return { mix: { bank: n.bank / all, credit: n.credit / all, debit: n.debit / all, offline: n.offline / all }, assumed: false };
}

/** What the association covered over `rows`, in cents. */
export function coveredOver(rows: ReadonlyArray<MixTransaction>): number {
  return rows.reduce((s, t) => s + (coveredFeeCents(t) ?? 0), 0);
}
