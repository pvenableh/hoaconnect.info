/**
 * Decisions (docs/spec-decisions.md, "The records"): the kinds, choices and
 * limits the schema script, the routes and the pages share, and the row shapes
 * the pure modules read.
 *
 * The row shapes are local until the operator applies
 * scripts/create-decisions-collections.ts and the types are regenerated; step 2
 * swaps them for the generated ones (HoaPoll, HoaPollOption, HoaPollVote, …).
 * They are structural on purpose: callers read narrow `fields` lists.
 *
 * Directus returns decimal columns as strings, so every weight and percentage
 * here is `number | string`; `parseDecimal` in weighting.ts reads them.
 *
 * Pure: no Directus, no H3, no clock.
 */

export const DECISION_KINDS = ["poll", "ballot"] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

export const DECISION_STATUSES = ["draft", "open", "closed"] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export const RESULTS_VISIBILITIES = ["after_vote", "after_close"] as const;
export type ResultsVisibility = (typeof RESULTS_VISIBILITIES)[number];

export const THRESHOLD_BASES = ["votes_cast", "eligible"] as const;
export type ThresholdBase = (typeof THRESHOLD_BASES)[number];

export const WEIGHTINGS = ["unit", "percentage"] as const;
export type Weighting = (typeof WEIGHTINGS)[number];

export const VOTE_LOG_ACTIONS = ["cast", "changed", "withdrawn"] as const;
export type VoteLogAction = (typeof VOTE_LOG_ACTIONS)[number];

// ── Limits (route-checked; the columns only hold them) ──────────────────────

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 12;
export const MAX_BODY_LENGTH = 20_000;
export const MAX_OPTION_LABEL_LENGTH = 200;
export const MAX_OPTION_SUMMARY_LENGTH = 500;
export const MAX_OPTION_TAGS = 6;
export const MAX_OPTION_TAG_LENGTH = 40;
export const MAX_COST_NOTE_LENGTH = 120;
export const MAX_OPTION_IMAGES = 6;
export const MAX_OPTION_ATTACHMENTS = 5;
export const MAX_OPTION_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_OPTION_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** An option key (the id votes and the ledger carry). Today's keys are 2–8 characters. */
export const MAX_OPTION_KEY_LENGTH = 64;

export const QUORUM_RANGE = { min: 0, max: 100 } as const;
export const THRESHOLD_RANGE = { min: 50, max: 100 } as const;
/** `hoa_units.voting_weight`: 0 < w ≤ 100, four decimal places. */
export const VOTING_WEIGHT_RANGE = { minExclusive: 0, max: 100, decimals: 4 } as const;

// ── Row shapes ──────────────────────────────────────────────────────────────

export type Ref = string | { id?: string | null } | null | undefined;
type Decimal = number | string | null | undefined;

/** `hoa_polls`, with the decision fields. */
export interface DecisionRow {
  id: string;
  kind?: DecisionKind | null;
  status?: DecisionStatus | string | null;
  title?: string | null;
  description?: string | null;
  body?: string | null;
  cover_image?: Ref;
  allow_multiple?: boolean | null;
  is_anonymous?: boolean | null;
  target_audience?: string | null;
  results_visibility?: ResultsVisibility | null;
  closes_at?: string | null;
  opened_at?: string | null;
  closed_at?: string | null;
  quorum_percent?: Decimal;
  threshold_percent?: Decimal;
  threshold_base?: ThresholdBase | null;
  weighting?: Weighting | null;
  eligible_units?: number | null;
  eligible_weight?: Decimal;
  organization?: Ref;
}

/**
 * `hoa_poll_options`. `id` is the row's UUID (`decisionOptionId(poll, key)`);
 * `key` is what `hoa_poll_votes.option_id` and the ledger tally carry. Keys are
 * unique within a poll only: two test polls on the live instance both use
 * `o1` and `o2`, so a key cannot be the primary key.
 */
export interface DecisionOptionRow {
  id: string;
  key: string;
  poll?: Ref;
  organization?: Ref;
  sort?: number | null;
  label: string;
  summary?: string | null;
  tags?: string[] | null;
  cost?: Decimal;
  cost_note?: string | null;
}

/** `hoa_poll_eligible_units`: written once, when a ballot opens. */
export interface EligibleUnitRow {
  poll?: Ref;
  organization?: Ref;
  /** Null once the unit itself is deleted; the frozen number and weight stay. */
  unit: string | null;
  unit_number: string | null;
  weight: Decimal;
}

/** `hoa_poll_votes`. A poll's row is a member's (`user`); a ballot's is a unit's (`unit`, `user` null). */
export interface DecisionVoteRow {
  id: string;
  poll?: Ref;
  option_id: string;
  user?: Ref;
  unit?: Ref;
  cast_by?: Ref;
  organization?: Ref;
  date_created?: string | null;
  date_updated?: string | null;
}

/** `hoa_poll_vote_log`: append-only. */
export interface VoteLogRow {
  poll?: Ref;
  organization?: Ref;
  unit?: Ref;
  member?: Ref;
  action: VoteLogAction;
  option_ids: string[];
  at: string;
}

/** `hoa_units`, as weighting reads it. */
export interface WeightedUnitRow {
  id: string;
  unit_number?: string | null;
  status?: string | null;
  voting_weight?: Decimal;
}

/** `hoa_member_units`, as ballot eligibility reads it. */
export interface OwnerLinkRow {
  unit_id?: Ref;
  member_type?: string | null;
  end_date?: string | null;
}

export function refId(ref: Ref): string | null {
  if (!ref) return null;
  if (typeof ref === "string") return ref;
  return ref.id ?? null;
}

/** A row's kind; a row written before the field existed is a poll. */
export function kindOf(row: Pick<DecisionRow, "kind">): DecisionKind {
  return row.kind === "ballot" ? "ballot" : "poll";
}
