/**
 * Opening a ballot (docs/spec-decisions.md, "Opening a ballot").
 *
 * Before anything is written the board sees what opening will fix: the units
 * on the eligibility list (every ACTIVE unit of the community), how many of
 * them have no current owner on file (they stay on the list and count toward
 * quorum, but cannot vote until an owner is added), the weighting in words,
 * and the quorum and threshold in words. `ballotPreflight` is that answer;
 * confirming writes exactly its `entries`.
 *
 * Pure: no Directus, no H3, no clock (the caller passes `now`).
 */
import { isCurrentVoterLink } from "./access";
import { formatShare } from "./outcome";
import { MIN_OPTIONS, refId, type DecisionRow, type OwnerLinkRow, type Ref, type ThresholdBase, type Weighting, type WeightedUnitRow } from "./records";
import {
  chooseWeighting,
  formatInterest,
  parseDecimal,
  weightingRefusalSentence,
  weightingSentence,
  type EligibleEntry,
  type UnitRef,
} from "./weighting";

/** A `hoa_member_units` row as the preflight reads it: the link, its status and its member's status. */
export interface PreflightLink extends OwnerLinkRow {
  readonly status?: string | null;
  readonly member_id?: Ref | { readonly id?: string | null; readonly status?: string | null; readonly user?: Ref };
}

/** Can this link vote: an owner's now, or a representative's with voting on; not archived, its member active. */
export function isVotingOwnerLink(link: PreflightLink, now: Date): boolean {
  if (link.status === "archived") return false;
  if (!isCurrentVoterLink(link, now)) return false;
  const member = link.member_id;
  if (member && typeof member === "object" && "status" in member && member.status != null) return member.status === "active";
  return true;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Unit numbers in the order people read them: 2 before 10, "1A" before "1B". */
export function byUnitNumber(a: { unit_number?: string | null }, b: { unit_number?: string | null }): number {
  return String(a.unit_number ?? "").localeCompare(String(b.unit_number ?? ""), undefined, { numeric: true, sensitivity: "base" });
}

/** The quorum and threshold in words, as the preflight and the decision page say them. */
export function rulesSentence(input: {
  readonly weighting: Weighting;
  readonly quorumPercent?: number | string | null;
  readonly thresholdPercent?: number | string | null;
  readonly thresholdBase?: ThresholdBase | null;
}): string {
  const q = parseDecimal(input.quorumPercent);
  const quorum = q !== null && q > 0 && q <= 100 ? q : null;
  const t = parseDecimal(input.thresholdPercent);
  const threshold = t !== null && t >= 50 && t <= 100 ? t : null;
  const ofWhat = input.thresholdBase === "eligible" ? "the eligible vote" : "the votes cast";

  const turnout =
    quorum === null
      ? null
      : input.weighting === "percentage"
        ? `units holding at least ${formatShare(quorum)} of the vote take part`
        : `at least ${formatShare(quorum)} of the units vote`;

  if (threshold === null) {
    const plurality = "The option with the most votes is chosen; a tie decides nothing";
    return turnout ? `${plurality}, provided ${turnout}.` : `${plurality}. No quorum is required.`;
  }
  const passes = `one option gets at least ${formatShare(threshold)} of ${ofWhat}`;
  return turnout ? `Passes if ${turnout} and ${passes}.` : `Passes if ${passes}. No quorum is required.`;
}

export type BallotPreflight =
  | {
      readonly ok: true;
      readonly weighting: Weighting;
      readonly weightingSentence: string;
      readonly eligibleUnits: number;
      readonly eligibleWeight: number;
      /** "Weights total 99.9800%", when percentage weights do not total 100. Opening is still allowed. */
      readonly totalWarning: string | null;
      /** Units on the list with no current owner on file. */
      readonly unitsWithoutOwner: readonly UnitRef[];
      /** "3 units have no owner on file and cannot vote until one is added". */
      readonly ownerWarning: string | null;
      readonly rulesSentence: string;
      /** What confirming freezes, in unit-number order. */
      readonly entries: readonly EligibleEntry[];
    }
  | {
      readonly ok: false;
      readonly reason: "partial" | "invalid" | "no_units";
      readonly units: readonly UnitRef[];
      readonly sentence: string;
    };

/**
 * What opening this ballot will fix, from the community's units and their
 * owner links. Inactive and archived units are left off; units are listed in
 * unit-number order.
 */
export function ballotPreflight(input: {
  readonly decision: Pick<DecisionRow, "quorum_percent" | "threshold_percent" | "threshold_base">;
  readonly units: readonly WeightedUnitRow[];
  readonly links: readonly PreflightLink[];
  readonly now: Date;
}): BallotPreflight {
  const units = [...input.units].sort(byUnitNumber);
  const choice = chooseWeighting(units);
  if ("reason" in choice) return { ok: false, reason: choice.reason, units: choice.units, sentence: weightingRefusalSentence(choice) };
  if (!choice.entries.length) {
    return { ok: false, reason: "no_units", units: [], sentence: "This community has no active units, so a ballot has no one to ask." };
  }

  const owned = new Set(
    input.links.filter((l) => isVotingOwnerLink(l, input.now)).map((l) => refId(l.unit_id)).filter((u): u is string => !!u)
  );
  const unitsWithoutOwner = choice.entries.filter((e) => !owned.has(e.unit)).map((e) => ({ id: e.unit, unitNumber: e.unitNumber }));
  const n = unitsWithoutOwner.length;

  return {
    ok: true,
    weighting: choice.weighting,
    weightingSentence: weightingSentence(choice.weighting, choice.eligibleWeight),
    eligibleUnits: choice.eligibleUnits,
    eligibleWeight: choice.eligibleWeight,
    totalWarning: choice.totalIsNot100 ? `Weights total ${formatInterest(choice.eligibleWeight)}` : null,
    unitsWithoutOwner,
    ownerWarning: n
      ? `${plural(n, "unit has", "units have")} no owner on file and cannot vote until one is added. ${n === 1 ? "It stays on the list and counts" : "They stay on the list and count"} toward quorum.`
      : null,
    rulesSentence: rulesSentence({
      weighting: choice.weighting,
      quorumPercent: input.decision.quorum_percent,
      thresholdPercent: input.decision.threshold_percent,
      thresholdBase: input.decision.threshold_base ?? null,
    }),
    entries: choice.entries,
  };
}

// ── The preflight the open route answers with ───────────────────────────────

export type OpenRefusal = "options" | "deadline_passed" | "multiple" | "partial" | "invalid" | "no_units";

/** What `POST /api/org/polls/:id/open` shows before confirming; a ballot's entries stay on the server. */
export type OpenPreflight =
  | { readonly kind: "poll"; readonly ok: true; readonly options: number }
  | ({ readonly kind: "ballot"; readonly options: number } & Omit<Extract<BallotPreflight, { ok: true }>, "entries">)
  | { readonly kind: "poll" | "ballot"; readonly ok: false; readonly reason: OpenRefusal; readonly sentence: string; readonly units: readonly UnitRef[] };

/** Why this draft cannot be put to the community now, whatever its kind; null when it can. */
export function openRefusal(
  decision: Pick<DecisionRow, "kind" | "closes_at" | "allow_multiple">,
  optionCount: number,
  now: Date
): { reason: OpenRefusal; sentence: string } | null {
  if (optionCount < MIN_OPTIONS) return { reason: "options", sentence: `A decision needs at least ${MIN_OPTIONS} options before it opens.` };
  const closes = decision.closes_at ? new Date(decision.closes_at).getTime() : NaN;
  if (Number.isFinite(closes) && closes <= now.getTime()) {
    return { reason: "deadline_passed", sentence: "Its deadline has already passed. Set a later one before opening." };
  }
  if (decision.kind === "ballot" && decision.allow_multiple === true) {
    return { reason: "multiple", sentence: "A ballot is one choice per unit; turn off multiple choice before opening." };
  }
  return null;
}

/** The whole preflight: the general refusals, then (a ballot) the eligibility list it would freeze. */
export function openPreflight(input: {
  readonly decision: Pick<DecisionRow, "kind" | "closes_at" | "allow_multiple" | "quorum_percent" | "threshold_percent" | "threshold_base">;
  readonly optionCount: number;
  readonly units: readonly WeightedUnitRow[];
  readonly links: readonly PreflightLink[];
  readonly now: Date;
}): { readonly preflight: OpenPreflight; readonly entries: readonly EligibleEntry[] } {
  const kind = input.decision.kind === "ballot" ? "ballot" : "poll";
  const refusal = openRefusal(input.decision, input.optionCount, input.now);
  if (refusal) return { preflight: { kind, ok: false, ...refusal, units: [] }, entries: [] };
  if (kind === "poll") return { preflight: { kind, ok: true, options: input.optionCount }, entries: [] };
  const pf = ballotPreflight({ decision: input.decision, units: input.units, links: input.links, now: input.now });
  if ("reason" in pf) return { preflight: { kind, ok: false, reason: pf.reason, sentence: pf.sentence, units: pf.units }, entries: [] };
  const { entries, ...shown } = pf;
  return { preflight: { kind, options: input.optionCount, ...shown }, entries };
}
