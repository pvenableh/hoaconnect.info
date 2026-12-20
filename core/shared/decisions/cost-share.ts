/**
 * What an option costs ONE owner (docs/spec-decision-track.md, slice 4): their
 * units' share of the option's cost, by voting weight where the community has
 * defined it (`chooseWeighting`: every active unit has one), else an equal
 * split across the active units. Always an estimate: what a unit is actually
 * billed is the board's to decide.
 *
 * Pure: no Directus, no H3, no clock.
 */
import type { WeightedUnitRow } from "./records";
import { chooseWeighting } from "./weighting";

export interface CostShare {
  /** The owner's part of the whole, 0–1. */
  readonly fraction: number;
  /** How many active units they own. */
  readonly units: number;
  /** The community's active units. */
  readonly of: number;
  readonly basis: "weight" | "equal";
}

/** Null for someone who owns no active unit here. */
export function costShareOf(units: readonly WeightedUnitRow[], ownedUnitIds: readonly string[]): CostShare | null {
  const active = units.filter((u) => u.status == null || u.status === "active");
  const mine = new Set(ownedUnitIds);
  const owned = active.filter((u) => mine.has(u.id));
  if (!owned.length) return null;
  const counted = { units: owned.length, of: active.length };

  const choice = chooseWeighting(active);
  if (choice.ok && choice.weighting === "percentage") {
    const weight = choice.entries.filter((e) => mine.has(e.unit)).reduce((sum, e) => sum + e.weight, 0);
    return { ...counted, fraction: weight / choice.eligibleWeight, basis: "weight" };
  }
  return { ...counted, fraction: owned.length / active.length, basis: "equal" };
}

/**
 * A cost note that says the figure is already each unit's. "each unit's
 * windows" names what the whole cost covers, not a price per unit.
 */
const PER_UNIT = /\b(per|a|each)\s+(unit|home|house|apartment|door|owner)\b(?!\s*['’]s?\b)|\/\s*(unit|home)\b|^\s*each\b(?!\s+(unit|home|house|apartment|door|owner)['’])/i;

const about = (n: number): string =>
  n < 1
    ? "under $1"
    : `about ${Math.round(n).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })}`;

/** "Your share: about $657", with how it was worked out. Null when there is nothing to add to the cost line. */
export function costShareWords(
  option: { readonly cost: number | null; readonly cost_note: string | null },
  share: CostShare | null | undefined
): { readonly amount: string; readonly how: string } | null {
  const { cost } = option;
  if (!share || cost == null || cost <= 0) return null;
  const whose = share.units === 1 ? "Your unit's share" : `Your ${share.units} units' share`;

  if (option.cost_note && PER_UNIT.test(option.cost_note)) {
    // One unit: the cost line already says it.
    if (share.units === 1) return null;
    return { amount: `${whose}: ${about(cost * share.units)}`, how: "Estimate: the cost above is for each unit." };
  }
  const how =
    share.basis === "weight"
      ? `Estimate, by ${share.units === 1 ? "your unit's" : "your units'"} voting weight.`
      : `Estimate, split equally between ${share.of} units.`;
  return { amount: `${whose}: ${about(cost * share.fraction)}`, how };
}
