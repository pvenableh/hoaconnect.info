/**
 * One charge to several homes (docs/spec-payments-desk.md §6.1). Pure: the
 * route's preview and its write make the same drafts, one per home and owner,
 * with `unitAmounts("equal")` and `ownerShares`.
 */
import { byUnitLabel, ownerShares, unitAmounts, type CoOwnerSplit, type SplitUnit } from "./split";
import type { BillableLink } from "./engine";
import type { UnitFacts } from "./engine";

/** The most charges one run makes. */
export const BULK_MAX = 1000;

export interface BulkDraft {
  unitId: string;
  memberId: string;
  cents: number;
}

export interface BulkPlan {
  drafts: BulkDraft[];
  totalCents: number;
  /** Homes billed (a home with two owners makes two charges). */
  homes: number;
  /** Asked homes with no current owner. */
  skipped: string[];
}

export function planBulkCharges(input: {
  /** Every home of the community. */
  units: readonly UnitFacts[];
  /** Current owners' links. */
  links: readonly BillableLink[];
  chosen: "all" | readonly string[];
  amountCents: number;
  coOwnerSplit: CoOwnerSplit;
}): BulkPlan {
  const wanted = input.chosen === "all" ? null : new Set(input.chosen);
  const units: SplitUnit[] = input.units
    .filter((u) => !wanted || wanted.has(u.unitId))
    .map((u) => ({ ...u, links: input.links.filter((l) => l.unit === u.unitId) }));
  const split = unitAmounts("equal", input.amountCents, units, 1);
  // "equal" never refuses a run; only a percentage split does.
  const { amounts, skipped } = "refused" in split ? { amounts: new Map<string, number>(), skipped: [] } : split;

  const drafts: BulkDraft[] = [];
  let homes = 0;
  for (const u of [...units].sort(byUnitLabel)) {
    const unitCents = amounts.get(u.unitId);
    if (unitCents == null) continue;
    const shares = ownerShares(unitCents, u.links, input.coOwnerSplit).filter((s) => s.cents > 0);
    if (!shares.length) continue;
    homes++;
    for (const s of shares) drafts.push({ unitId: u.unitId, memberId: s.memberId, cents: s.cents });
  }
  return {
    drafts,
    totalCents: drafts.reduce((t, d) => t + d.cents, 0),
    homes,
    skipped: skipped.flatMap((s) => s.unitIds),
  };
}

/** One charge's replay key: the same run never bills a home's owner twice. */
export const bulkKey = (runKey: string, d: Pick<BulkDraft, "unitId" | "memberId">) => `bulk:${runKey}:${d.unitId}:${d.memberId}`;
