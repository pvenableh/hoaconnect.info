/**
 * Planning a special assessment (docs/spec-funds.md §5). Pure, in cents. The
 * preview route returns this as is and the publish route writes exactly these
 * charges, so preview always equals publish.
 *
 * - `equal`: the same share per unit.
 * - `per_unit_rate`: shares weighted by the unit's rate (missing = 1).
 * - `ownership_pct`: shares weighted by each unit's percentage interest; if
 *   any unit lacks one, every unit gets an equal share. Within a unit the
 *   owners split it by their ownership percentage, as dues do.
 *   Under the other two methods the unit's responsible owner pays it all.
 * - Each member's share is split across installments by `share` (weights);
 *   rounding remainders go to the first unit, owner and installment, so every
 *   level sums to the cent.
 * Units with no owner link cannot be billed: they are left out of the split
 * and listed in `unbilledUnits`.
 */
import { responsibleLink, splitCents, type BillableLink } from "#core/shared/billing/engine";

export type AssessMethod = "equal" | "per_unit_rate" | "ownership_pct";

export interface AssessUnit {
  unitId: string;
  /** The unit's member links; only owners are billed. */
  links: BillableLink[];
  /** `per_unit_rate` weight. Missing means 1. */
  rate?: number | null;
  /** `ownership_pct` weight: the unit's percentage interest. */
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
  method: AssessMethod;
  units: AssessUnit[];
  installments: Array<{ dueDate: string; share: number }>;
}): {
  charges: AssessChargeDraft[];
  perUnit: Array<{ unitId: string; cents: number }>;
  totalCents: number;
  unbilledUnits: string[];
} {
  if (!Number.isInteger(input.totalCents) || input.totalCents <= 0) throw new Error("totalCents must be a positive whole number of cents");
  if (input.installments.length === 0) throw new Error("at least one installment is needed");
  if (input.installments.some((i) => !(i.share > 0))) throw new Error("every installment share must be positive");

  const billable = input.units.filter((u) => owners(u.links).length > 0);
  const unbilledUnits = input.units.filter((u) => owners(u.links).length === 0).map((u) => u.unitId);
  if (billable.length === 0) return { charges: [], perUnit: [], totalCents: 0, unbilledUnits };

  const weights =
    input.method === "equal"
      ? billable.map(() => 1)
      : input.method === "per_unit_rate"
        ? billable.map((u) => (u.rate != null && u.rate > 0 ? u.rate : 1))
        : billable.map((u) => u.percentageInterest ?? null);
  const unitShares = byWeights(input.totalCents, weights);
  const installmentWeights = input.installments.map((i) => i.share);

  const charges: AssessChargeDraft[] = [];
  const perUnit: Array<{ unitId: string; cents: number }> = [];
  billable.forEach((u, i) => {
    const unitCents = unitShares[i]!;
    perUnit.push({ unitId: u.unitId, cents: unitCents });
    const ownerLinks = owners(u.links);
    const members =
      input.method === "ownership_pct"
        ? (() => {
            const shares = splitCents(unitCents, ownerLinks);
            return ownerLinks.map((l, k) => ({ memberId: l.member, cents: shares[k]! }));
          })()
        : [{ memberId: responsibleLink(ownerLinks).member, cents: unitCents }];
    for (const m of members) {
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
  });

  return { charges, perUnit, totalCents: charges.reduce((s, c) => s + c.amountCents, 0), unbilledUnits };
}
