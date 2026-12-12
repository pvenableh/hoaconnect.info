/**
 * Planning a special assessment (docs/spec-funds.md §5,
 * docs/spec-payments-desk.md §2). Pure, in cents. The preview route returns
 * this as is and the publish route writes exactly these charges, so preview
 * always equals publish. Both splits are billing/split.ts's, as dues are.
 *
 * - `equal`: the same share per unit.
 * - `unit_rate`: the total weighted by each unit's dues rate; a unit with none
 *   is left out and listed (`noRateUnits`).
 * - `percent_interest`: weighted by each unit's percentage interest; if any
 *   billed unit lacks one the plan refuses (`refused`), because every other
 *   share would be wrong.
 * - Within a unit: the responsible owner pays (`primary`), or the current
 *   owners split it by ownership percentage (`ownership`).
 * - Each member's share is split across installments by `share` (weights);
 *   rounding remainders go to the first installment, so every level sums to
 *   the cent.
 * Units with no owner link cannot be billed: they are left out of the split
 * and listed in `unbilledUnits`.
 */
import { splitCents, type BillableLink } from "../billing/engine";
import { byUnitLabel, ownerShares, unitAmounts, weightedShares, type CoOwnerSplit, type SplitMethod, type SplitRefusal } from "../billing/split";

export interface AssessUnit {
  unitId: string;
  /** The unit number: rounding ties go to the first in natural order. */
  label?: string | null;
  /** The unit's member links; only owners are billed. */
  links: BillableLink[];
  /** `unit_rate` weight: the unit's dues rate. */
  duesRateCents?: number | null;
  /** `percent_interest` weight: the unit's percentage interest. */
  percentageInterest?: number | null;
}

export interface AssessChargeDraft {
  unitId: string;
  memberId: string;
  dueDate: string;
  amountCents: number;
  /** 1-based. */
  installment: number;
  installments: number;
}

/** Split `total` by positive weights; equal when any weight is missing or not positive. */
function byWeights(total: number, weights: Array<number | null | undefined>): number[] {
  if (weights.length === 0) return [];
  return splitCents(
    total,
    weights.map((w, i) => ({ member: String(i), unit: "", ownership_percentage: w ?? null })),
  );
}

const owners = (links: BillableLink[]) => links.filter((l) => (l.member_type ?? "owner") === "owner");

export function planAssessment(input: {
  totalCents: number;
  splitMethod: SplitMethod;
  coOwnerSplit: CoOwnerSplit;
  units: AssessUnit[];
  installments: Array<{ dueDate: string; share: number }>;
}): {
  charges: AssessChargeDraft[];
  perUnit: Array<{ unitId: string; cents: number }>;
  totalCents: number;
  unbilledUnits: string[];
  noRateUnits: string[];
  refused: SplitRefusal | null;
} {
  if (!Number.isInteger(input.totalCents) || input.totalCents <= 0) throw new Error("totalCents must be a positive whole number of cents");
  if (input.installments.length === 0) throw new Error("at least one installment is needed");
  if (input.installments.some((i) => !(i.share > 0))) throw new Error("every installment share must be positive");

  const unbilledUnits = input.units.filter((u) => owners(u.links).length === 0).map((u) => u.unitId);
  let billable = input.units.filter((u) => owners(u.links).length > 0);
  let noRateUnits: string[] = [];
  if (input.splitMethod === "unit_rate") {
    noRateUnits = billable.filter((u) => !(u.duesRateCents != null && u.duesRateCents > 0)).map((u) => u.unitId);
    billable = billable.filter((u) => !noRateUnits.includes(u.unitId));
  }
  const nothing = { charges: [], perUnit: [], totalCents: 0, unbilledUnits, noRateUnits, refused: null };
  if (billable.length === 0) return nothing;

  const asSplit = billable.map((u) => ({
    unitId: u.unitId,
    label: String(u.label ?? u.unitId),
    duesRateCents: u.duesRateCents ?? null,
    weight: u.percentageInterest ?? null,
    links: u.links,
  }));
  let shareOf: Map<string, number>;
  if (input.splitMethod === "percent_interest") {
    const result = unitAmounts("percent_interest", input.totalCents, asSplit, 1);
    if ("refused" in result) return { ...nothing, refused: result.refused };
    shareOf = result.amounts;
  } else {
    const sorted = [...asSplit].sort(byUnitLabel);
    const shares = weightedShares(input.totalCents, sorted.map((u) => (input.splitMethod === "unit_rate" ? u.duesRateCents! : 1)));
    shareOf = new Map(sorted.map((u, i) => [u.unitId, shares[i]!]));
  }

  const installmentWeights = input.installments.map((i) => i.share);
  const charges: AssessChargeDraft[] = [];
  const perUnit: Array<{ unitId: string; cents: number }> = [];
  for (const u of billable) {
    const unitCents = shareOf.get(u.unitId)!;
    perUnit.push({ unitId: u.unitId, cents: unitCents });
    for (const m of ownerShares(unitCents, u.links, input.coOwnerSplit)) {
      const parts = byWeights(m.cents, installmentWeights);
      parts.forEach((amountCents, k) => {
        if (amountCents <= 0) return;
        charges.push({
          unitId: u.unitId,
          memberId: m.memberId,
          dueDate: input.installments[k]!.dueDate,
          amountCents,
          installment: k + 1,
          installments: input.installments.length,
        });
      });
    }
  }

  return { charges, perUnit, totalCents: charges.reduce((s, c) => s + c.amountCents, 0), unbilledUnits, noRateUnits, refused: null };
}
