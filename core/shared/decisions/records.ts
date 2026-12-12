/**
 * Decisions (docs/spec-decisions.md, "The records"): the kinds, choices and
 * limits the schema script, the routes and the pages share, and the row shapes
 * the pure modules read.
 *
 * The row shapes are the generated ones (HoaPoll, HoaPollOption, HoaPollVote,
 * …), narrowed: callers read narrow `fields` lists. Directus returns decimal
 * columns as strings, so every weight and percentage here is
 * `number | string`; `parseDecimal` in weighting.ts reads them.
 *
 * Pure: no Directus, no H3, no clock.
 */
import type {
  HoaMemberUnit,
  HoaPoll,
  HoaPollEligibleUnit,
  HoaPollOption,
  HoaPollVote,
  HoaPollVoteLog,
  HoaUnit,
} from "../../types/directus";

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
// 4 MB like every upload: one request to a Vercel function carries 4.5 MB at most.
export const MAX_OPTION_ATTACHMENT_BYTES = 4 * 1024 * 1024;
/** An option key (the id votes and the ledger carry). Today's keys are 2–8 characters. */
export const MAX_OPTION_KEY_LENGTH = 64;

export const QUORUM_RANGE = { min: 0, max: 100 } as const;
export const THRESHOLD_RANGE = { min: 50, max: 100 } as const;
/** `hoa_units.voting_weight`: 0 < w ≤ 100, four decimal places. */
export const VOTING_WEIGHT_RANGE = { minExclusive: 0, max: 100, decimals: 4 } as const;

// ── Row shapes ──────────────────────────────────────────────────────────────
//
// The generated types (core/types/directus.ts), narrowed for how the routes
// read them: every field but the keys is optional, because a route reads a
// narrow `fields` list, and decimal columns are widened to `number | string`,
// because Directus returns decimals as strings whatever the generator says.

export type Ref = string | { id?: string | null } | null | undefined;
type Decimal = number | string | null | undefined;

/** `T` with `Keep` required, everything else optional, and `Dec` read as decimals. */
type Narrow<T, Keep extends keyof T, Dec extends keyof T = never> = Pick<T, Keep> &
  Partial<Omit<T, Keep | Dec>> & { [P in Dec]?: Decimal };

/** `hoa_polls`, with the decision fields. */
export type DecisionRow = Narrow<HoaPoll, "id", "quorum_percent" | "threshold_percent" | "eligible_weight">;

/**
 * `hoa_poll_options`. `id` is the row's UUID (`decisionOptionId(poll, key)`);
 * `key` is what `hoa_poll_votes.option_id` and the ledger tally carry. Keys are
 * unique within a poll only: two test polls on the live instance both use
 * `o1` and `o2`, so a key cannot be the primary key.
 */
export type DecisionOptionRow = Narrow<HoaPollOption, "id" | "key" | "label", "cost">;

/**
 * `hoa_poll_eligible_units`: written once, when a ballot opens. `unit` is null
 * once the unit itself is deleted; the frozen number and weight stay.
 */
export type EligibleUnitRow = Narrow<Omit<HoaPollEligibleUnit, "id" | "date_created">, "unit" | "unit_number", "weight">;

/** `hoa_poll_votes`. A poll's row is a member's (`user`); a ballot's is a unit's (`unit`, `user` null). */
export type DecisionVoteRow = Narrow<HoaPollVote, "id" | "option_id">;

/** `hoa_poll_vote_log`: append-only. */
export type VoteLogRow = Narrow<Omit<HoaPollVoteLog, "id">, "action" | "at"> & { option_ids: string[] };

/** `hoa_units`, as weighting reads it. A row read without `status` counts as active. */
export type WeightedUnitRow = Narrow<Omit<HoaUnit, "status">, "id", "voting_weight"> & {
  status?: HoaUnit["status"] | null;
};

/** `hoa_member_units`, as ballot eligibility reads it. */
export type OwnerLinkRow = Pick<HoaMemberUnit, "unit_id" | "member_type" | "end_date" | "can_vote">;

export function refId(ref: Ref): string | null {
  if (!ref) return null;
  if (typeof ref === "string") return ref;
  return ref.id ?? null;
}

/** A row's kind; a row written before the field existed is a poll. */
export function kindOf(row: { readonly kind?: DecisionKind | string | null }): DecisionKind {
  return row.kind === "ballot" ? "ballot" : "poll";
}
