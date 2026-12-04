/**
 * The outcome of a decision (docs/spec-decisions.md, "Closing and the outcome").
 *
 * `decideOutcome` is the one function closing by hand and the auto-close both
 * run. Quorum and threshold are computed on WEIGHT, which equals the unit count
 * under `unit` weighting, and in ten-thousandths so a share is never lost to
 * floating point.
 *
 *   no_votes     nobody voted (before quorum: an empty ballot is that, first)
 *   no_quorum    a ballot with a quorum, and the weight that voted is below
 *                quorum × eligible weight
 *   chosen       one option meets the threshold, or under plurality has the
 *                most weight alone
 *   tied         plurality, and two or more options share the top weight; or a
 *                threshold of exactly 50% that two options both meet
 *   not_passed   a threshold is set and no option reaches it
 *
 * A threshold is met at "at least" the share: 60% of 10 votes is met by 6.
 * Quorum likewise: 50% of 28 units is met by 14.
 *
 * Polls are one member, one vote: no quorum, no threshold, no weight. Their
 * `weightVoted` is votes cast, which on a multiple-choice poll exceeds the
 * number of people.
 *
 * Counts only, never a name: the sentence is what the ledger and the page say.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { kindOf, type DecisionKind, type ThresholdBase, type Weighting } from "./records";
import { fromScaled, parseDecimal, toScaled, type DecisionTally, type OptionTally } from "./weighting";

export const OUTCOMES = ["chosen", "tied", "not_passed", "no_quorum", "no_votes"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export interface OutcomeInput {
  readonly kind: DecisionKind | null | undefined;
  readonly tally: DecisionTally;
  /** Ballots: the frozen weighting. Polls: ignored. */
  readonly weighting?: Weighting | null;
  /** Ballots: the size of the frozen eligibility list. */
  readonly eligibleUnits?: number | null;
  /** Ballots: the frozen total weight (the unit count under `unit`). Decimal strings are read. */
  readonly eligibleWeight?: number | string | null;
  readonly quorumPercent?: number | string | null;
  readonly thresholdPercent?: number | string | null;
  readonly thresholdBase?: ThresholdBase | null;
}

/** An option with its place on the ballot (1-based), as the sentence names it. */
export interface PlacedOption extends OptionTally {
  readonly position: number;
}

export interface OutcomeResult {
  readonly outcome: Outcome;
  /** The chosen option, when `chosen`. */
  readonly chosen: PlacedOption | null;
  /** The options with the top weight (two or more when tied); empty when nobody voted. */
  readonly leaders: readonly PlacedOption[];
  /** Null when no quorum is set (and on every poll). */
  readonly quorumMet: boolean | null;
  readonly sentence: string;
}

// ── Formatting ──────────────────────────────────────────────────────────────

/** A share for a sentence: at most two places, no trailing zeros. "50%", "61.25%", "57.14%". */
export function formatShare(percent: number): string {
  const rounded = Math.round(percent * 100) / 100;
  return `${Number(rounded.toFixed(2))}%`;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** "Option 2, Hotel Chic Dark". */
function nameOf(o: PlacedOption): string {
  return `Option ${o.position}, ${o.label}`;
}

/** "Option 1, A, and Option 3, B"; three or more: "Option 1, A, Option 2, B, and Option 3, C". */
function namesOf(options: readonly PlacedOption[]): string {
  const names = options.map(nameOf);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

/** A share of scaled weights, in percent. */
function shareOf(part: number, whole: number): number {
  return whole > 0 ? (part / whole) * 100 : 0;
}

// ── The decision ────────────────────────────────────────────────────────────

/** Read a percentage setting; out-of-range or junk is "not set". */
function percentSetting(value: unknown, min: number): number | null {
  const n = parseDecimal(value);
  if (n === null || n < min || n > 100) return null;
  return n;
}

export function decideOutcome(input: OutcomeInput): OutcomeResult {
  const kind = kindOf({ kind: input.kind ?? null });
  const placed: PlacedOption[] = input.tally.options.map((o, i) => ({ ...o, position: i + 1 }));
  const W = toScaled(input.tally.weightVoted);
  const voted = input.tally.voted;

  if (kind === "poll") return pollOutcome(placed, voted, W);

  const weighting: Weighting = input.weighting === "percentage" ? "percentage" : "unit";
  const eligibleUnits = input.eligibleUnits ?? 0;
  const E = toScaled(parseDecimal(input.eligibleWeight) ?? eligibleUnits);
  const quorum = percentSetting(input.quorumPercent, 0);
  const threshold = percentSetting(input.thresholdPercent, 50);
  const base: ThresholdBase = input.thresholdBase === "eligible" ? "eligible" : "votes_cast";

  const say = sentences({ weighting, eligibleUnits, E, W, voted, base });

  if (W <= 0 || voted === 0) {
    return { outcome: "no_votes", chosen: null, leaders: [], quorumMet: quorum === null ? null : false, sentence: say.noVotes() };
  }

  const quorumMet = quorum === null ? null : W * 100 * 10_000 >= toScaled(quorum) * E;
  const quorumClause = quorum === null ? "" : `, quorum of ${formatShare(quorum)} met`;
  if (quorumMet === false) {
    return { outcome: "no_quorum", chosen: null, leaders: leadersOf(placed), quorumMet, sentence: `Quorum of ${formatShare(quorum!)} not met: ${say.turnout()}` };
  }

  const leaders = leadersOf(placed);

  if (threshold !== null) {
    const B = base === "eligible" ? E : W;
    const meets = placed.filter((o) => o.weight > 0 && toScaled(o.weight) * 100 * 10_000 >= toScaled(threshold) * B);
    const thresholdWords = `threshold of ${formatShare(threshold)} of ${base === "eligible" ? "the eligible vote" : "the votes cast"}`;
    if (meets.length === 1) {
      const chosen = meets[0]!;
      return {
        outcome: "chosen",
        chosen,
        leaders,
        quorumMet,
        sentence: `${nameOf(chosen)}, was chosen: ${say.turnout()}${quorumClause}, ${say.share(chosen)}, ${thresholdWords} met`,
      };
    }
    if (meets.length > 1) {
      return {
        outcome: "tied",
        chosen: null,
        leaders: meets,
        quorumMet,
        sentence: `Tied between ${namesOf(meets)}: ${say.turnout()}${quorumClause}, ${say.each(meets)}`,
      };
    }
    return {
      outcome: "not_passed",
      chosen: null,
      leaders,
      quorumMet,
      sentence: `No option reached the ${thresholdWords}: ${say.turnout()}${quorumClause}; the most was ${namesOf(leaders)}, with ${leaders.length > 1 ? say.each(leaders) : say.share(leaders[0]!)}`,
    };
  }

  if (leaders.length === 1) {
    const chosen = leaders[0]!;
    return {
      outcome: "chosen",
      chosen,
      leaders,
      quorumMet,
      sentence: `${nameOf(chosen)}, was chosen: ${say.turnout()}${quorumClause}, ${say.share(chosen)}`,
    };
  }
  return {
    outcome: "tied",
    chosen: null,
    leaders,
    quorumMet,
    sentence: `Tied between ${namesOf(leaders)}: ${say.turnout()}${quorumClause}, ${say.each(leaders)}`,
  };
}

/** The options sharing the top weight; none when nobody voted for anything. */
function leadersOf(placed: readonly PlacedOption[]): PlacedOption[] {
  const top = placed.reduce((max, o) => Math.max(max, toScaled(o.weight)), 0);
  if (top <= 0) return [];
  return placed.filter((o) => toScaled(o.weight) === top);
}

/** The pieces of a ballot's sentence, under its weighting. */
function sentences(s: {
  weighting: Weighting;
  eligibleUnits: number;
  E: number;
  W: number;
  voted: number;
  base: ThresholdBase;
}) {
  const units = (n: number) => `${n} ${plural(n, "unit", "units")}`;
  const B = s.base === "eligible" ? s.E : s.W;
  const ofWhat = s.base === "eligible" ? "the eligible vote" : "the votes cast";

  if (s.weighting === "unit") {
    const whole = s.base === "eligible" ? s.eligibleUnits : s.voted;
    const wholeWords = s.base === "eligible" ? `${whole} eligible ${plural(whole, "vote", "votes")}` : `${whole} ${plural(whole, "vote", "votes")}`;
    return {
      turnout: () => `${s.voted} of ${units(s.eligibleUnits)} voted`,
      noVotes: () => `No votes were cast: none of the ${units(s.eligibleUnits)} voted`,
      share: (o: PlacedOption) => `${o.votes} of ${wholeWords}`,
      each: (os: readonly PlacedOption[]) => `${os[0]!.votes} ${plural(os[0]!.votes, "vote", "votes")} each`,
    };
  }

  return {
    turnout: () => `units holding ${formatShare(shareOf(s.W, s.E))} of the vote took part (${s.voted} of ${units(s.eligibleUnits)})`,
    noVotes: () => `No votes were cast: none of the ${units(s.eligibleUnits)} voted`,
    share: (o: PlacedOption) => `${formatShare(shareOf(toScaled(o.weight), B))} of ${ofWhat} (${units(o.votes)})`,
    each: (os: readonly PlacedOption[]) =>
      `${formatShare(shareOf(toScaled(os[0]!.weight), B))} of ${ofWhat} each (${os.map((o) => o.votes).join(" and ")} units)`,
  };
}

/** A poll: plurality on votes, no quorum, no threshold. */
function pollOutcome(placed: readonly PlacedOption[], voted: number, W: number): OutcomeResult {
  const cast = fromScaled(W);
  const people = `${voted} ${plural(voted, "member", "members")} voted`;
  if (W <= 0 || voted === 0) return { outcome: "no_votes", chosen: null, leaders: [], quorumMet: null, sentence: "No votes were cast" };
  const leaders = leadersOf(placed);
  if (leaders.length === 1) {
    const chosen = leaders[0]!;
    return {
      outcome: "chosen",
      chosen,
      leaders,
      quorumMet: null,
      sentence: `${nameOf(chosen)}, was chosen: ${people}, ${chosen.votes} of ${cast} ${plural(cast, "vote", "votes")}`,
    };
  }
  return {
    outcome: "tied",
    chosen: null,
    leaders,
    quorumMet: null,
    sentence: `Tied between ${namesOf(leaders)}: ${people}, ${leaders[0]!.votes} ${plural(leaders[0]!.votes, "vote", "votes")} each`,
  };
}

/**
 * A poll's tally in the decision shape, from the counts the server tallies
 * today (`PollTally` in core/shared/ledger/entries.ts). Each vote weighs one.
 */
export function decisionTallyFromPoll(tally: {
  readonly results: readonly { readonly optionId: string; readonly label: string; readonly count: number }[];
  readonly votesCast: number;
  readonly voters: number;
}): DecisionTally {
  return {
    options: tally.results.map((r) => ({ key: r.optionId, label: r.label, votes: r.count, weight: r.count })),
    voted: tally.voters,
    weightVoted: tally.votesCast,
  };
}
