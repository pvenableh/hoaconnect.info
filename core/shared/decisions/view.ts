/**
 * One decision as a caller may see it (docs/spec-decisions.md, "Who sees a
 * vote" and "Results visibility"): its options, the caller's own state (their
 * poll vote, or their units' votes with who cast them and the change log), and
 * results only as far as visibility allows.
 *
 * The routes read every vote row with the app's token, so this is the privacy
 * boundary, and it has one rule: **a name never leaves against a choice**
 * except a unit's to its own current owners (and a representative of theirs
 * who may vote for it). Everyone else gets counts and
 * turnout, and counts only once results are visible:
 *
 *   ballot                  turnout only until closed, for every hat
 *   poll, after_close       turnout only until closed, for every hat
 *   poll, after_vote        the tally once the caller has voted; whoever runs
 *                           decisions sees it throughout
 *   closed                  the tally and the outcome, for everyone who sees it
 *
 * Pure: no Directus, no H3, no clock (the caller passes `now`).
 */
import { fullName } from "../members/display-name";
import {
  ballotUnitsFor,
  canSeeDecision,
  currentOwnedUnitIds,
  decideBallotVote,
  decidePollVote,
  seesUnitVote,
  type DecisionViewer,
  type VoteRefusal,
} from "./access";
import { decideOutcome, formatShare, type Outcome } from "./outcome";
import {
  kindOf,
  refId,
  type DecisionKind,
  type DecisionOptionRow,
  type DecisionRow,
  type DecisionVoteRow,
  type EligibleUnitRow,
  type OwnerLinkRow,
  type ResultsVisibility,
  type VoteLogAction,
  type VoteLogRow,
  type WeightedUnitRow,
  type Weighting,
} from "./records";
import { costShareOf, type CostShare } from "./cost-share";
import { eligibleTotals, parseDecimal, tallyBallot, type DecisionTally, type OptionTally } from "./weighting";
import { decisionFileOut, filesByOption, type DecisionFileOut } from "./files";
import { sanitizeRichText } from "../rich-text";

// ── Inputs ──────────────────────────────────────────────────────────────────

/** A vote row as the routes read it: `cast_by` may come with the member's name. */
export type VoteRowIn = DecisionVoteRow;
/** A log row as the routes read it: `member` may come with the member's name. */
export type VoteLogIn = VoteLogRow;

export interface DecisionRowsIn {
  readonly decision: DecisionRow;
  /** This decision's `hoa_poll_options` rows (any order). Empty: the JSON `options` until step 6 drops it. */
  readonly options: readonly DecisionOptionRow[];
  readonly votes: readonly VoteRowIn[];
  readonly eligible: readonly EligibleUnitRow[];
  /** The decision's vote log; only a unit's own rows ever leave, to its owners. */
  readonly log?: readonly VoteLogIn[];
  /** Its options' image and attachment junction rows (`directus_files_id` expanded), when read. */
  readonly files?: OptionFilesIn;
  /** The community's active units with their weights, for an owner's share of a cost. Read for one decision's page. */
  readonly units?: readonly WeightedUnitRow[];
}

/** `hoa_poll_options_images` and `hoa_poll_options_attachments` rows of one decision. */
export interface OptionFilesIn {
  readonly images?: readonly any[];
  readonly attachments?: readonly any[];
}

export interface DecisionCaller {
  readonly viewer: DecisionViewer;
  readonly userId: string | null;
  /** The caller's `hoa_members` row here. */
  readonly memberId: string | null;
  /** The caller's `hoa_member_units` rows here. */
  readonly links: readonly OwnerLinkRow[];
  readonly now: Date;
}

// ── Outputs ─────────────────────────────────────────────────────────────────

export interface DecisionOptionOut {
  /** The option key, under the name the poll card has always read. */
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly summary: string | null;
  readonly tags: string[];
  readonly cost: number | null;
  readonly cost_note: string | null;
  /** In order; empty when the files were not read (the list) or there are none. */
  readonly images: readonly DecisionFileOut[];
  readonly attachments: readonly DecisionFileOut[];
}

export interface UnitVoteOut {
  readonly unitId: string;
  readonly unitNumber: string | null;
  /** May the caller set it now? A representative may not change a vote someone else set. */
  readonly canVote: boolean;
  /** Why not, when they may not. */
  readonly refusal: VoteRefusal | null;
  /** The unit's choice, who last set it and when; null until someone votes for the unit. */
  readonly vote: { readonly optionId: string; readonly castBy: string | null; readonly at: string | null } | null;
  /** Newest first. */
  readonly log: readonly { readonly action: VoteLogAction; readonly optionIds: string[]; readonly by: string | null; readonly at: string }[];
}

export interface DecisionYou {
  readonly canVote: boolean;
  /** Why not, when the caller is asked but cannot vote now. */
  readonly refusal: VoteRefusal | null;
  /** Poll: the caller's own choice. */
  readonly mine: { readonly optionIds: string[]; readonly at: string | null } | null;
  /** Ballot: the eligible units the caller may vote for: owned, or represented with voting on. */
  readonly units: readonly UnitVoteOut[];
  /** An owner's part of an option's cost; null for anyone else, and on lists. */
  readonly costShare: CostShare | null;
}

export interface DecisionResultsOut {
  /** Whether counts are shown. Turnout always is. */
  readonly visible: boolean;
  readonly turnout: {
    /** People (poll) or units (ballot) that voted. */
    readonly voted: number;
    /** Vote rows: on a multiple-choice poll, more than `voted`. */
    readonly votesCast: number;
    /** Ballots: the frozen list. */
    readonly eligibleUnits: number | null;
    readonly eligibleWeight: number | null;
    readonly weightVoted: number;
    readonly weighting: Weighting | null;
    readonly sentence: string;
  };
  /** Per option in ballot order, only when visible. */
  readonly options: readonly OptionTally[] | null;
  /** Once closed. */
  readonly outcome: { readonly outcome: Outcome; readonly sentence: string } | null;
}

export interface DecisionItem {
  readonly id: string;
  readonly kind: DecisionKind;
  readonly status: string | null;
  readonly title: string;
  readonly description: string | null;
  readonly body: string | null;
  /** Served through the asset proxy; only the id (and url) when the file's fields were not read. */
  readonly cover: DecisionFileOut | null;
  readonly allow_multiple: boolean;
  readonly is_anonymous: boolean;
  readonly target_audience: string | null;
  readonly results_visibility: ResultsVisibility;
  readonly closes_at: string | null;
  readonly opened_at: string | null;
  readonly closed_at: string | null;
  readonly quorum_percent: number | null;
  readonly threshold_percent: number | null;
  readonly threshold_base: string | null;
  readonly weighting: Weighting | null;
  readonly eligible_units: number | null;
  readonly eligible_weight: number | null;
  readonly organization: string | null;
  readonly date_created: string | null;
  readonly options: readonly DecisionOptionOut[];
  readonly you: DecisionYou;
  readonly results: DecisionResultsOut;
}

// ── Pieces ──────────────────────────────────────────────────────────────────

/** A ballot is always after_close; a poll defaults to after_vote. */
export function resultsVisibilityOf(decision: Pick<DecisionRow, "kind" | "results_visibility">): ResultsVisibility {
  if (kindOf(decision) === "ballot") return "after_close";
  return decision.results_visibility === "after_close" ? "after_close" : "after_vote";
}

/** May this caller see the counts now? */
export function resultsVisible(
  decision: Pick<DecisionRow, "kind" | "status" | "results_visibility">,
  who: { readonly runs: boolean; readonly hasVoted: boolean }
): boolean {
  if (decision.status === "closed") return true;
  if (resultsVisibilityOf(decision) === "after_close") return false;
  return who.runs || who.hasVoted;
}

/**
 * The options in ballot order: the option rows. The JSON `options` column a
 * poll carried before them is no longer read (docs/spec-decisions.md, step 6):
 * every decision has rows, and the column goes with the schema change.
 */
export function optionsOf(rows: readonly DecisionOptionRow[], files: OptionFilesIn = {}): DecisionOptionOut[] {
  const images = filesByOption(files.images);
  const attachments = filesByOption(files.attachments);
  return [...rows]
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
    .map((o) => ({
      id: o.key,
      key: o.key,
      label: o.label,
      summary: o.summary ?? null,
      tags: Array.isArray(o.tags) ? o.tags : [],
      cost: parseDecimal(o.cost),
      cost_note: o.cost_note ?? null,
      images: images.get(o.id) ?? [],
      attachments: attachments.get(o.id) ?? [],
    }));
}

/** A poll's tally: one vote weighs one; `voted` is people. Votes for an option not on it are left out. */
export function tallyPoll(options: readonly { key: string; label: string }[], votes: readonly VoteRowIn[]): DecisionTally {
  const keys = new Set(options.map((o) => o.key));
  const counts = new Map<string, number>();
  const people = new Set<string>();
  let cast = 0;
  for (const v of votes) {
    if (!keys.has(v.option_id)) continue;
    counts.set(v.option_id, (counts.get(v.option_id) ?? 0) + 1);
    people.add(refId(v.user) ?? refId(v.cast_by) ?? v.id);
    cast += 1;
  }
  return {
    options: options.map((o) => ({ key: o.key, label: o.label, votes: counts.get(o.key) ?? 0, weight: counts.get(o.key) ?? 0 })),
    voted: people.size,
    weightVoted: cast,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "17 of 28 units have voted" (and the share of the vote when weighted); "12 people have voted". */
export function turnoutSentence(input: {
  kind: DecisionKind;
  voted: number;
  eligibleUnits: number | null;
  weightVoted: number;
  eligibleWeight: number | null;
  weighting: Weighting | null;
}): string {
  if (input.kind === "ballot") {
    const of = input.eligibleUnits ?? 0;
    const base = `${input.voted} of ${plural(of, "unit", "units")} ${input.voted === 1 ? "has" : "have"} voted`;
    if (input.weighting === "percentage" && input.eligibleWeight) {
      return `${base}, ${formatShare((input.weightVoted / input.eligibleWeight) * 100)} of the vote`;
    }
    return base;
  }
  if (!input.voted) return "Nobody has voted yet";
  return `${plural(input.voted, "person has", "people have")} voted`;
}

const nameOf = (ref: unknown): string | null =>
  ref && typeof ref === "object" ? fullName(ref as { first_name?: string | null; last_name?: string | null }) : null;

// ── The result, as closing records it ───────────────────────────────────────

export interface DecisionResult {
  readonly kind: DecisionKind;
  readonly options: readonly DecisionOptionOut[];
  readonly tally: DecisionTally;
  /** Ballots: the frozen totals (the poll's fields, else summed from the list). */
  readonly eligibleUnits: number | null;
  readonly eligibleWeight: number | null;
  readonly weighting: Weighting | null;
  readonly outcome: ReturnType<typeof decideOutcome>;
}

/**
 * The tally and outcome of a decision as its rows stand: what closing writes
 * to the ledger and what the reminder engine's "closed" stage says. A ballot
 * is tallied by weight from its FROZEN eligibility list; a poll one vote, one
 * weight. Counts only.
 */
export function decisionResult(rows: Pick<DecisionRowsIn, "decision" | "options" | "votes" | "eligible">): DecisionResult {
  const { decision } = rows;
  const kind = kindOf(decision);
  const options = optionsOf(rows.options);
  const pollId = decision.id;
  const votes = rows.votes.filter((v) => !v.poll || refId(v.poll) === pollId);
  if (kind === "poll") {
    const tally = tallyPoll(options, votes);
    return { kind, options, tally, eligibleUnits: null, eligibleWeight: null, weighting: null, outcome: decideOutcome({ kind, tally }) };
  }
  const eligible = rows.eligible.filter((e) => !e.poll || refId(e.poll) === pollId);
  const frozen = eligibleTotals(eligible);
  const eligibleUnits = decision.eligible_units ?? frozen.units;
  const eligibleWeight = parseDecimal(decision.eligible_weight) ?? frozen.weight;
  const weighting: Weighting = decision.weighting === "percentage" ? "percentage" : "unit";
  const tally = tallyBallot(options, votes, eligible);
  const outcome = decideOutcome({
    kind,
    tally,
    weighting,
    eligibleUnits,
    eligibleWeight,
    quorumPercent: decision.quorum_percent,
    thresholdPercent: decision.threshold_percent,
    thresholdBase: decision.threshold_base ?? null,
  });
  return { kind, options, tally, eligibleUnits, eligibleWeight, weighting, outcome };
}

// ── The whole view ──────────────────────────────────────────────────────────

/**
 * The decision for this caller, or null when they may not see it (a draft, or
 * an audience that does not reach them).
 */
export function decisionView(rows: DecisionRowsIn, caller: DecisionCaller): DecisionItem | null {
  const { decision } = rows;
  const { viewer, now } = caller;
  if (!canSeeDecision(decision, viewer)) return null;
  const kind = kindOf(decision);
  const options = optionsOf(rows.options, rows.files);
  const pollId = decision.id;
  const votes = rows.votes.filter((v) => !v.poll || refId(v.poll) === pollId);
  const eligible = rows.eligible.filter((e) => !e.poll || refId(e.poll) === pollId);
  const log = (rows.log ?? []).filter((l) => !l.poll || refId(l.poll) === pollId);

  let you: DecisionYou;
  let tally: DecisionTally;
  let eligibleUnits: number | null = null;
  let eligibleWeight: number | null = null;
  let hasVoted: boolean;

  if (kind === "ballot") {
    const frozen = eligibleTotals(eligible);
    eligibleUnits = decision.eligible_units ?? frozen.units;
    eligibleWeight = parseDecimal(decision.eligible_weight) ?? frozen.weight;
    tally = tallyBallot(options, votes, eligible);

    const eligibleIds = eligible.map((e) => refId(e.unit)).filter((u): u is string => !!u);
    const mine = ballotUnitsFor(caller.links, eligibleIds, now).filter((u) => seesUnitVote(caller.links, u, now));
    const votedUnitIds = votes.map((v) => refId(v.unit)).filter((u): u is string => !!u);
    const setByOthersUnitIds = votes
      .filter((v) => !caller.memberId || refId(v.cast_by as never) !== caller.memberId)
      .map((v) => refId(v.unit))
      .filter((u): u is string => !!u);
    const decide = (unitId: string | null) =>
      decideBallotVote({ decision, viewer, links: caller.links, eligibleUnitIds: eligibleIds, votedUnitIds, setByOthersUnitIds, unitId, now });
    const units: UnitVoteOut[] = mine.map((unitId) => {
      const row = votes.find((v) => refId(v.unit) === unitId);
      const decided = decide(unitId);
      return {
        unitId,
        canVote: decided.ok,
        refusal: "reason" in decided ? decided.reason : null,
        unitNumber: eligible.find((e) => refId(e.unit) === unitId)?.unit_number ?? null,
        vote: row ? { optionId: row.option_id, castBy: nameOf(row.cast_by), at: row.date_updated ?? row.date_created ?? null } : null,
        log: log
          .filter((l) => refId(l.unit) === unitId)
          .sort((a, b) => String(b.at).localeCompare(String(a.at)))
          .map((l) => ({ action: l.action, optionIds: Array.isArray(l.option_ids) ? l.option_ids : [], by: nameOf(l.member), at: l.at })),
      };
    });
    hasVoted = units.some((u) => u.vote);
    const canVote = units.some((u) => u.canVote);
    const none = units.length ? null : decide(null);
    const refusal = canVote ? null : (units[0]?.refusal ?? (none && "reason" in none ? none.reason : null));
    you = { canVote, refusal, mine: null, units, costShare: null };
  } else {
    tally = tallyPoll(options, votes);
    const own = caller.userId ? votes.filter((v) => refId(v.user) === caller.userId) : [];
    hasVoted = own.length > 0;
    const decided = decidePollVote(decision, viewer, hasVoted, now);
    const at = own.map((v) => v.date_updated ?? v.date_created ?? "").sort().pop() || null;
    you = {
      canVote: decided.ok,
      refusal: "reason" in decided ? decided.reason : null,
      mine: hasVoted ? { optionIds: own.map((v) => v.option_id), at } : null,
      units: [],
      costShare: null,
    };
  }
  // Owners only: a tenant's or representative's links are not owner links.
  if (rows.units) you = { ...you, costShare: costShareOf(rows.units, currentOwnedUnitIds(caller.links, now)) };

  const visible = resultsVisible(decision, { runs: viewer.runs, hasVoted });
  const closed = decision.status === "closed";
  const outcome =
    closed && visible
      ? decideOutcome({
          kind,
          tally,
          weighting: decision.weighting ?? null,
          eligibleUnits,
          eligibleWeight,
          quorumPercent: decision.quorum_percent,
          thresholdPercent: decision.threshold_percent,
          thresholdBase: decision.threshold_base ?? null,
        })
      : null;

  return {
    id: decision.id,
    kind,
    status: decision.status ?? null,
    title: decision.title ?? "",
    description: decision.description ?? null,
    // Sanitized again on the way out: the page renders it with v-html, and a
    // row written around the routes must not reach it as stored.
    body: sanitizeRichText(decision.body) || null,
    cover: decisionFileOut(decision.cover_image ?? null),
    allow_multiple: kind === "poll" && decision.allow_multiple === true,
    is_anonymous: decision.is_anonymous === true,
    target_audience: decision.target_audience ?? null,
    results_visibility: resultsVisibilityOf(decision),
    closes_at: decision.closes_at ?? null,
    opened_at: decision.opened_at ?? null,
    closed_at: decision.closed_at ?? null,
    quorum_percent: parseDecimal(decision.quorum_percent),
    threshold_percent: parseDecimal(decision.threshold_percent),
    threshold_base: decision.threshold_base ?? null,
    weighting: decision.weighting ?? null,
    eligible_units: eligibleUnits,
    eligible_weight: eligibleWeight,
    organization: refId(decision.organization as never),
    date_created: decision.date_created ?? null,
    options,
    you,
    results: {
      visible,
      turnout: {
        voted: tally.voted,
        votesCast: kind === "ballot" ? tally.voted : votes.filter((v) => options.some((o) => o.key === v.option_id)).length,
        eligibleUnits,
        eligibleWeight,
        weightVoted: tally.weightVoted,
        weighting: decision.weighting ?? null,
        sentence: turnoutSentence({ kind, voted: tally.voted, eligibleUnits, weightVoted: tally.weightVoted, eligibleWeight, weighting: decision.weighting ?? null }),
      },
      options: visible ? tally.options : null,
      outcome: outcome ? { outcome: outcome.outcome, sentence: outcome.sentence } : null,
    },
  };
}
