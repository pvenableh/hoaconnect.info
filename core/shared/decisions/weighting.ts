/**
 * Voting weight (docs/spec-decisions.md, "Voting weight").
 *
 * One unit, one vote is the default. A ballot is weighted by percentage
 * interest only when EVERY active unit has a `voting_weight`; when some do and
 * some do not, opening is refused, naming the units without one. The weights
 * are frozen on the eligibility list when the ballot opens, so a later edit to
 * a unit changes no open or closed ballot: the tally reads the frozen rows,
 * never the units.
 *
 * Weights are summed in ten-thousandths (integers), so 28 units of 3.5714%
 * total exactly 99.9992% and not 99.99919999999999%.
 *
 * Polls are never weighted.
 *
 * Pure: no Directus, no H3, no clock.
 */
import {
  VOTING_WEIGHT_RANGE,
  refId,
  type DecisionOptionRow,
  type Ref,
  type EligibleUnitRow,
  type Weighting,
  type WeightedUnitRow,
} from "./records";

const SCALE = 10_000;

/** A decimal column (Directus returns strings) as a number; null for blank or junk. */
export function parseDecimal(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

/** In ten-thousandths, the unit every sum here is made in. */
export function toScaled(n: number): number {
  return Math.round(n * SCALE);
}

export function fromScaled(n: number): number {
  return n / SCALE;
}

/** A percentage with four places, as the units page and the preflight show it: "100.0000%". */
export function formatInterest(n: number): string {
  return `${fromScaled(toScaled(n)).toFixed(VOTING_WEIGHT_RANGE.decimals)}%`;
}

/** Is this a voting weight the units page may save? 0 < w ≤ 100, at most four places. */
export function isValidVotingWeight(n: number): boolean {
  if (!Number.isFinite(n) || n <= VOTING_WEIGHT_RANGE.minExclusive || n > VOTING_WEIGHT_RANGE.max) return false;
  return Math.abs(n * SCALE - Math.round(n * SCALE)) < 1e-6;
}

/**
 * A voting weight as a route receives it: absent (undefined: leave it), blank
 * or null (clear it), or a valid weight. A percent sign and spaces are
 * forgiven; anything else is refused with the sentence the units page shows.
 */
export function votingWeightInput(raw: unknown): { value: number | null } | { error: string } | null {
  if (raw === undefined) return null;
  if (raw === null || (typeof raw === "string" && raw.trim() === "")) return { value: null };
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[%\s]/g, ""));
  if (!isValidVotingWeight(n)) {
    return { error: "A voting weight is a percentage above 0 and at most 100, with up to four decimal places." };
  }
  return { value: fromScaled(toScaled(n)) };
}

/** Where a community's voting weights stand, as the units page says it. */
export function weightsStatus(units: readonly WeightedUnitRow[]): {
  readonly weighted: number;
  readonly active: number;
  readonly total: number;
  readonly sentence: string;
  readonly tone: "plain" | "warn";
} {
  const active = units.filter(isActiveUnit);
  let weighted = 0;
  let scaled = 0;
  for (const u of active) {
    const w = parseDecimal(u.voting_weight);
    if (w === null) continue;
    weighted += 1;
    scaled += toScaled(w);
  }
  const total = fromScaled(scaled);
  if (!weighted) {
    return { weighted, active: active.length, total, tone: "plain", sentence: "One unit, one vote: no unit has a voting weight." };
  }
  if (weighted < active.length) {
    const missing = active.length - weighted;
    return {
      weighted,
      active: active.length,
      total,
      tone: "warn",
      sentence: `${weighted} of ${active.length} active units have a weight, so a ballot cannot open: fill in the other ${missing === 1 ? "one" : missing}, or clear them all for one unit, one vote.`,
    };
  }
  return {
    weighted,
    active: active.length,
    total,
    tone: scaled === 100 * SCALE ? "plain" : "warn",
    sentence:
      scaled === 100 * SCALE
        ? `Every active unit has a weight: ballots are weighted by percentage interest, total ${formatInterest(total)}.`
        : `Every active unit has a weight, but they total ${formatInterest(total)}, not 100%. Ballots still open, as shares of that total.`,
  };
}

export interface UnitRef {
  readonly id: string;
  readonly unitNumber: string | null;
}

/** One unit as the eligibility list will freeze it. */
export interface EligibleEntry {
  readonly unit: string;
  readonly unitNumber: string | null;
  readonly weight: number;
}

export type WeightingChoice =
  | {
      readonly ok: true;
      readonly weighting: Weighting;
      readonly entries: readonly EligibleEntry[];
      readonly eligibleUnits: number;
      /** The unit count under `unit`; the summed interest under `percentage`. */
      readonly eligibleWeight: number;
      /** Percentage weighting whose weights do not total exactly 100. */
      readonly totalIsNot100: boolean;
    }
  | {
      readonly ok: false;
      /** `partial`: some units have a weight and some do not. `invalid`: a stored weight is out of range. */
      readonly reason: "partial" | "invalid";
      readonly units: readonly UnitRef[];
    };

/** Is the unit active? A row read without `status` counts; inactive and archived do not. */
function isActiveUnit(unit: WeightedUnitRow): boolean {
  return unit.status == null || unit.status === "active";
}

/**
 * Choose the weighting for a ballot from the community's units, and the
 * entries the eligibility list freezes. Inactive and archived units are left
 * off. The entries keep the order given (the caller sorts by unit number).
 */
export function chooseWeighting(units: readonly WeightedUnitRow[]): WeightingChoice {
  const active = units.filter(isActiveUnit);
  const weighted: { unit: WeightedUnitRow; weight: number }[] = [];
  const missing: UnitRef[] = [];
  const invalid: UnitRef[] = [];

  for (const unit of active) {
    const ref = { id: unit.id, unitNumber: unit.unit_number ?? null };
    const w = parseDecimal(unit.voting_weight);
    if (w === null) {
      if (unit.voting_weight === null || unit.voting_weight === undefined || unit.voting_weight === "") missing.push(ref);
      else invalid.push(ref);
    } else if (!isValidVotingWeight(w)) {
      invalid.push(ref);
    } else {
      weighted.push({ unit, weight: w });
    }
  }

  if (invalid.length) return { ok: false, reason: "invalid", units: invalid };
  if (weighted.length && missing.length) return { ok: false, reason: "partial", units: missing };

  if (!weighted.length) {
    const entries = active.map((u) => ({ unit: u.id, unitNumber: u.unit_number ?? null, weight: 1 }));
    return { ok: true, weighting: "unit", entries, eligibleUnits: entries.length, eligibleWeight: entries.length, totalIsNot100: false };
  }

  const entries = weighted.map(({ unit, weight }) => ({ unit: unit.id, unitNumber: unit.unit_number ?? null, weight }));
  const scaledTotal = entries.reduce((sum, e) => sum + toScaled(e.weight), 0);
  return {
    ok: true,
    weighting: "percentage",
    entries,
    eligibleUnits: entries.length,
    eligibleWeight: fromScaled(scaledTotal),
    totalIsNot100: scaledTotal !== 100 * SCALE,
  };
}

/** The weighting in words, for the preflight and the decision page. */
export function weightingSentence(weighting: Weighting, eligibleWeight: number): string {
  return weighting === "unit"
    ? "One vote per unit"
    : `Weighted by percentage interest, total ${formatInterest(eligibleWeight)}`;
}

/** The refusal in words, naming the units. */
export function weightingRefusalSentence(choice: Extract<WeightingChoice, { ok: false }>): string {
  const names = choice.units.map((u) => u.unitNumber || "a unit with no number");
  const list = names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return choice.reason === "partial"
    ? `Some units have a voting weight and ${names.length === 1 ? "one does" : `${names.length} do`} not: ${list}. Fill them in, or clear every weight to give each unit one vote.`
    : `${names.length === 1 ? "A unit has a voting weight" : `${names.length} units have voting weights`} outside 0–100%: ${list}.`;
}

/** The rows the open route writes: frozen copies, never references to the units. */
export function eligibleRowsFrom(
  entries: readonly EligibleEntry[],
  ids: { readonly poll: string; readonly organization: string }
): EligibleUnitRow[] {
  return entries.map((e) => ({
    poll: ids.poll,
    organization: ids.organization,
    unit: e.unit,
    unit_number: e.unitNumber,
    weight: e.weight,
  }));
}

// ── The tally, from the frozen list ─────────────────────────────────────────

export interface OptionTally {
  /** The option key (`hoa_poll_votes.option_id`). */
  readonly key: string;
  readonly label: string;
  /** Units (ballot) or votes (poll) for this option. */
  readonly votes: number;
  /** Their summed weight; equals `votes` under unit weighting and on a poll. */
  readonly weight: number;
}

export interface DecisionTally {
  /** In ballot order. */
  readonly options: readonly OptionTally[];
  /** Units that voted (ballot) or people who voted (poll). */
  readonly voted: number;
  /** The weight that voted (ballot); votes cast (poll). */
  readonly weightVoted: number;
}

/**
 * Tally a ballot from its unit votes and its FROZEN eligibility rows. A vote
 * from a unit not on the list, a second row for the same unit, or a vote for
 * an option that is not on the ballot is left out and counted in `ignored`.
 */
export function tallyBallot(
  options: readonly Pick<DecisionOptionRow, "key" | "label">[],
  votes: readonly { unit?: Ref; option_id: string }[],
  eligible: readonly Pick<EligibleUnitRow, "unit" | "weight">[]
): DecisionTally & { readonly ignored: number } {
  const weightOf = new Map<string, number>();
  for (const row of eligible) {
    const w = parseDecimal(row.weight);
    const unit = refId(row.unit);
    if (unit && w !== null) weightOf.set(unit, toScaled(w));
  }
  const keys = new Set(options.map((o) => o.key));
  const perOption = new Map<string, { votes: number; weight: number }>(options.map((o) => [o.key, { votes: 0, weight: 0 }]));
  const seen = new Set<string>();
  let ignored = 0;
  let voted = 0;
  let weightVoted = 0;

  for (const vote of votes) {
    const unit = refId(vote.unit);
    if (!unit || !weightOf.has(unit) || seen.has(unit) || !keys.has(vote.option_id)) {
      ignored += 1;
      continue;
    }
    seen.add(unit);
    const w = weightOf.get(unit)!;
    const slot = perOption.get(vote.option_id)!;
    slot.votes += 1;
    slot.weight += w;
    voted += 1;
    weightVoted += w;
  }

  return {
    options: options.map((o) => {
      const slot = perOption.get(o.key)!;
      return { key: o.key, label: o.label, votes: slot.votes, weight: fromScaled(slot.weight) };
    }),
    voted,
    weightVoted: fromScaled(weightVoted),
    ignored,
  };
}

/** The frozen totals of an eligibility list: what `eligible_units` and `eligible_weight` record. */
export function eligibleTotals(eligible: readonly Pick<EligibleUnitRow, "weight">[]): { units: number; weight: number } {
  const scaled = eligible.reduce((sum, row) => sum + toScaled(parseDecimal(row.weight) ?? 0), 0);
  return { units: eligible.length, weight: fromScaled(scaled) };
}
