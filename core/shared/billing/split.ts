/**
 * How a charge is split (docs/spec-payments-desk.md §2; D9). Two questions,
 * stored apart:
 *
 *   split_method    how much each UNIT owes: the same for every unit (`equal`),
 *                   each unit's own stored amount (`unit_rate`,
 *                   hoa_units.dues_rate, monthly), or its share of a whole by
 *                   percentage interest (`percent_interest`,
 *                   hoa_units.voting_weight).
 *   co_owner_split  who IN the unit pays it: the responsible owner (`primary`)
 *                   or every current owner by ownership_percentage
 *                   (`ownership`; equal when any is missing).
 *
 * Pure, in whole cents. Rounding is largest remainder; ties go to the first
 * unit (by label, natural sort), then the first owner, then the first fund in
 * the group, so every level sums exactly to its parent. Dues (engine.ts) and
 * assessments (funds/assessment.ts) both split through here.
 */
import type { BillableLink } from "./engine";

export type SplitMethod = "equal" | "unit_rate" | "percent_interest";
export type CoOwnerSplit = "primary" | "ownership";

export const SPLIT_METHODS: readonly SplitMethod[] = ["equal", "unit_rate", "percent_interest"];
export const CO_OWNER_SPLITS: readonly CoOwnerSplit[] = ["primary", "ownership"];

export interface SplitUnit {
  unitId: string;
  label: string;
  /** hoa_units.dues_rate, a monthly amount. */
  duesRateCents: number | null;
  /** hoa_units.voting_weight: the percentage interest. */
  weight: number | null;
  /** The unit's current member links; only owners are billed. */
  links: BillableLink[];
}

export type SplitRefusal = { reason: "no_rate" | "no_weight" | "no_owner"; unitIds: string[] };

/**
 * The old names, by `payment_schedules.amount_source` (D9's table, §2.1).
 * Read while a row has no `split_method`; the 4.1 script rewrites every row.
 */
export const LEGACY: Record<string, { split_method: SplitMethod; co_owner_split: CoOwnerSplit }> = {
  fixed: { split_method: "equal", co_owner_split: "primary" },
  per_unit_rate: { split_method: "unit_rate", co_owner_split: "primary" },
  ownership_pct: { split_method: "equal", co_owner_split: "ownership" },
};

/**
 * A schedule's method and co-owner split. A row with no `split_method` is read
 * from `amount_source` for BOTH answers: adding `co_owner_split` fills every
 * existing row with its default, which must not outrank `ownership_pct`.
 * `legacy` says the row has not been rewritten (see engine.ts: an old
 * per_unit_rate row billed the amount itself).
 */
export function splitOf(s: { split_method?: string | null; co_owner_split?: string | null; amount_source?: string | null }): {
  method: SplitMethod;
  coOwner: CoOwnerSplit;
  legacy: boolean;
} {
  if (SPLIT_METHODS.includes(s.split_method as SplitMethod)) {
    return { method: s.split_method as SplitMethod, coOwner: s.co_owner_split === "ownership" ? "ownership" : "primary", legacy: false };
  }
  const old = LEGACY[s.amount_source ?? "fixed"] ?? LEGACY.fixed!;
  return { method: old.split_method, coOwner: old.co_owner_split, legacy: true };
}

/** Unit labels in the order rounding ties use: "2" before "10". */
export const byUnitLabel = (a: { label: string; unitId: string }, b: { label: string; unitId: string }): number =>
  a.label.localeCompare(b.label, "en", { numeric: true }) || (a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0);

/** `totalCents` by positive weights, largest remainder, ties to the earlier entry. Equal when no weight is positive. */
export function weightedShares(totalCents: number, weights: readonly number[]): number[] {
  if (!weights.length) return [];
  const positive = weights.map((w) => (w > 0 ? w : 0));
  const usable = positive.some((w) => w > 0) ? positive : weights.map(() => 1);
  const sum = usable.reduce((a, b) => a + b, 0);
  const exact = usable.map((w) => (totalCents * w) / sum);
  // A hair of float error must not turn an exact share into one cent less.
  const shares = exact.map((x) => Math.floor(x + 1e-7));
  let left = totalCents - shares.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, rest: Math.round((x - shares[i]!) * 1e6) }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (let k = 0; left > 0; k++, left--) shares[order[k % order.length]!.i]! += 1;
  return shares;
}

/** Under `primary` the unit's primary-unit owner pays; else the earliest owner. */
export function responsibleLink(links: BillableLink[]): BillableLink {
  return [...links].sort(byResponsibility)[0]!;
}

function byResponsibility(a: BillableLink, b: BillableLink): number {
  const pa = a.is_primary_unit ? 0 : 1;
  const pb = b.is_primary_unit ? 0 : 1;
  if (pa !== pb) return pa - pb;
  const sa = a.start_date ?? "";
  const sb = b.start_date ?? "";
  if (sa !== sb) return sa < sb ? -1 : 1;
  return a.member < b.member ? -1 : a.member > b.member ? 1 : 0;
}

const owners = (links: BillableLink[]) => links.filter((l) => (l.member_type ?? "owner") === "owner");

/**
 * What each unit owes. `amountCents` is per unit per period under `equal`, the
 * community's total per period under `percent_interest`, and unused under
 * `unit_rate` (`duesRateCents × monthsInPeriod`).
 *
 * A unit with no owner is never billed. `unit_rate` skips a unit with no rate
 * and bills the others; `percent_interest` refuses the whole run when a billed
 * unit has no weight, because every other share would be wrong (D-20).
 */
export function unitAmounts(
  method: SplitMethod,
  amountCents: number,
  units: SplitUnit[],
  monthsInPeriod: number,
): { amounts: Map<string, number>; skipped: SplitRefusal[] } | { refused: SplitRefusal } {
  const sorted = [...units].sort(byUnitLabel);
  const billed = sorted.filter((u) => owners(u.links).length > 0);
  const skipped: SplitRefusal[] = [];
  const noOwner = sorted.filter((u) => owners(u.links).length === 0).map((u) => u.unitId);
  if (noOwner.length) skipped.push({ reason: "no_owner", unitIds: noOwner });
  const amounts = new Map<string, number>();

  if (method === "equal") {
    for (const u of billed) amounts.set(u.unitId, amountCents);
  } else if (method === "unit_rate") {
    const noRate: string[] = [];
    for (const u of billed) {
      if (u.duesRateCents == null || !(u.duesRateCents >= 0)) noRate.push(u.unitId);
      else amounts.set(u.unitId, u.duesRateCents * monthsInPeriod);
    }
    if (noRate.length) skipped.push({ reason: "no_rate", unitIds: noRate });
  } else {
    const noWeight = billed.filter((u) => !(typeof u.weight === "number" && u.weight > 0)).map((u) => u.unitId);
    if (noWeight.length) return { refused: { reason: "no_weight", unitIds: noWeight } };
    const shares = weightedShares(amountCents, billed.map((u) => u.weight!));
    billed.forEach((u, i) => amounts.set(u.unitId, shares[i]!));
  }
  return { amounts, skipped };
}

/** A unit's amount among the people who pay it. */
export function ownerShares(unitCents: number, links: BillableLink[], split: CoOwnerSplit): Array<{ memberId: string; cents: number }> {
  const own = owners(links);
  if (!own.length) return [];
  if (split === "primary") return [{ memberId: responsibleLink(own).member, cents: unitCents }];
  const sorted = [...own].sort(byResponsibility);
  const allKnown = sorted.every((l) => typeof l.ownership_percentage === "number" && l.ownership_percentage > 0);
  const shares = weightedShares(unitCents, sorted.map((l) => (allKnown ? l.ownership_percentage! : 1)));
  return sorted.map((l, i) => ({ memberId: l.member, cents: shares[i]! }));
}

/** A unit's amount across a schedule group's funds, by basis points; Σ = `totalCents`. */
export function fundShares(totalCents: number, shares: ReadonlyArray<{ fundId: string | null; bps: number }>): number[] {
  return weightedShares(totalCents, shares.map((s) => s.bps));
}

// ── Installments (PB.9a) ─────────────────────────────────────────────────────

/**
 * A period's amount billed in `count` monthly installments that add up
 * exactly: the same whole cents each month, the extra cents in the cycle's
 * last month ($1,600.00 in 3 → $533.33, $533.33, $533.34).
 */
export function installmentsOf(totalCents: number, count: number): number[] {
  const n = Math.max(1, Math.floor(count));
  const each = Math.floor(totalCents / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? totalCents - each * (n - 1) : each));
}

/** What the first `k` installments add up to. */
export function installmentsThrough(totalCents: number, count: number, k: number): number {
  const n = Math.max(1, Math.floor(count));
  if (k <= 0) return 0;
  return k >= n ? totalCents : Math.floor(totalCents / n) * k;
}

/**
 * Installment `index` (0-based) of a period split across funds: each fund's
 * slice is its share of what the installments have reached so far, less its
 * share of what they had reached before. So every installment's slices add up
 * to the installment, and every fund's slices add up to its period share
 * (`fundShares` of the whole is each share exactly).
 */
export function installmentSlices(periodShares: readonly number[], count: number, index: number): number[] {
  const total = periodShares.reduce((s, c) => s + c, 0);
  const weights = periodShares.map((c) => ({ fundId: null, bps: c }));
  const upTo = fundShares(installmentsThrough(total, count, index + 1), weights);
  const before = fundShares(installmentsThrough(total, count, index), weights);
  return upTo.map((c, i) => c - before[i]!);
}
