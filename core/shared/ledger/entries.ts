/**
 * Entry builders — the pure half of every ledger writer.
 *
 * A writer is two things: a server route that changes something, and a function
 * here that says what happened. Keeping the second half pure is what makes the
 * sentence a community reads in five years testable today, and it is the reason
 * Phase 4's transition entry could be verified before anything was written to a
 * database.
 *
 * The discipline every builder follows, taken from `buildTransitionAuditEntry`:
 *
 * - **Take the decision, not the database rows.** A builder describes what was
 *   decided, so the entry cannot drift from the change that was actually made.
 * - **Name people.** "Access changed for 3 managers" is useless to the board
 *   reading it two years later, and this is the permanent copy.
 * - **Take visibility from the catalogue**, never a literal. `./events` decides
 *   who may see an event type; a builder that hardcodes a string is the drift
 *   the policy module exists to prevent.
 * - **Take `occurredAt` as an argument.** No clock in here.
 *
 * `buildTransitionAuditEntry` lives in `core/shared/transition/audit.ts` rather
 * than here: it needs the whole `TransitionPlan`, and moving it would drag the
 * planner's types into every ledger consumer. It follows the same rules.
 */

import type { LedgerActor, LedgerEntry, LedgerVisibility } from "./entry";
import { LEDGER_SCHEMA_VERSION } from "./entry";
import { defaultVisibilityFor } from "./events";
import { ideaLedgerOutcome } from "../ideas/status";
import { isBankMove } from "../funds/bank-move";
import { levelLabel, type FinanceLevel } from "../finance/levels";
import { monthName } from "../finance/month-totals";
import { reportPeriodLabel } from "../finance/reports";
import {
  MANAGER_GRANT_KEYS,
  grantLabel,
  matchPreset,
  normalizeGrants,
  type ManagerGrantKey,
} from "../transition/grants";
import { METHOD_LABELS, isOfflineMethod } from "../receivables/record";
import { depositClosedSummary, type DepositTotals } from "../receivables/deposits";


export interface GrantChangeSubject {
  readonly memberId: string;
  /** The manager's name as it should read forever, even after the account goes. */
  readonly name: string;
  readonly email: string | null;
}

export interface GrantDiff {
  readonly added: readonly ManagerGrantKey[];
  readonly removed: readonly ManagerGrantKey[];
}

/**
 * What actually changed between two grant sets, in the canonical key order.
 *
 * Both sides run through `normalizeGrants` first, because stored grants are not
 * trustworthy as a shape: `hoa_members.manager_permissions` has a stale Directus
 * default of five keys predating `projects` and `activity`, so a row can come
 * back missing keys entirely. Comparing raw objects would report a permission as
 * "removed" when it was only ever absent.
 */
export function diffGrants(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined
): GrantDiff {
  const a = normalizeGrants(before);
  const b = normalizeGrants(after);
  return {
    added: MANAGER_GRANT_KEYS.filter((k) => !a[k] && b[k]),
    removed: MANAGER_GRANT_KEYS.filter((k) => a[k] && !b[k]),
  };
}

/** True when nothing moved — the caller should write no entry at all. */
export function isNoOpGrantChange(diff: GrantDiff): boolean {
  return diff.added.length === 0 && diff.removed.length === 0;
}

function list(keys: readonly ManagerGrantKey[]): string {
  const labels = keys.map(grantLabel);
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/**
 * The entry for a manager's permissions changing.
 *
 * Owner-visible, because VISION names grant changes among the things owners are
 * entitled to see: who is allowed to act for a community, and on whose
 * authority. The entry records WHICH permissions moved and who moved them —
 * never why, which is deliberation and belongs nowhere near this table.
 *
 * Returns `null` when nothing changed. A ledger that fills up with "no change"
 * rows is a ledger nobody reads, and an admin who toggles a switch twice has
 * done nothing to the community.
 */
export function buildGrantChangeEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly manager: GrantChangeSubject;
  readonly before: Record<string, unknown> | null | undefined;
  readonly after: Record<string, unknown> | null | undefined;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
  /** The preset the admin picked, when they picked one rather than a single switch. */
  readonly presetKey?: string | null;
}): LedgerEntry | null {
  const diff = diffGrants(input.before, input.after);
  if (isNoOpGrantChange(diff)) return null;

  const who = input.manager.name || input.manager.email || "A property manager";
  const parts: string[] = [];
  if (diff.added.length) parts.push(`gained ${list(diff.added)}`);
  if (diff.removed.length) parts.push(`lost ${list(diff.removed)}`);

  const after = normalizeGrants(input.after);
  const nothingLeft = MANAGER_GRANT_KEYS.every((k) => !after[k]);
  const preset = matchPreset(input.after);

  // The sentence a board reads. When every permission is gone, say so plainly
  // rather than listing seven removals — "has no permissions left" is the fact
  // that matters, and it is the one an offboarding is checked against.
  const summary = nothingLeft
    ? `${who}'s management permissions were all removed.`
    : `${who} ${parts.join(" and ")}.`;

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "manager_grants_changed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("manager_grants_changed"),
    summary,
    payload: {
      organization_name: input.organizationName,
      manager: {
        member_id: input.manager.memberId,
        name: input.manager.name || null,
        email: input.manager.email,
      },
      added: diff.added.map(grantLabel),
      removed: diff.removed.map(grantLabel),
      // The resulting arrangement, so a reader does not have to replay every
      // earlier entry to know what this manager could do afterwards.
      resulting_permissions: MANAGER_GRANT_KEYS.filter((k) => after[k]).map(grantLabel),
      preset: preset ? preset.label : null,
      preset_applied: input.presetKey ?? null,
    },
  };
}


/* ─────────────────────────────────────────────────────────────────────────────
 * helper_grant_changed, committee_member_changed (docs/spec-delegation.md)
 * ────────────────────────────────────────────────────────────────────────── */

export interface HelperHolderSubject {
  readonly kind: "member" | "team";
  readonly id: string;
  /** The member's or the team's name as it should read forever. */
  readonly name: string;
}

/** "the Grounds committee", or "the Test committee (Session 8)" when the name already says so. */
function committeePhrase(name: string): string {
  const n = name || "unnamed";
  return /\bcommittee\b/i.test(n) ? `the ${n}` : `the ${n} committee`;
}

function holderPhrase(h: HelperHolderSubject): string {
  if (h.kind === "team") {
    const p = committeePhrase(h.name);
    return p.charAt(0).toUpperCase() + p.slice(1);
  }
  return h.name || "A member";
}

function areaList(keys: readonly string[]): string {
  return list(keys as ManagerGrantKey[]);
}

/**
 * One helper area switched on or off for a member or a committee. The caller
 * builds it only when the switch moved: a no-op writes neither the row nor this.
 */
export function buildHelperGrantEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly holder: HelperHolderSubject;
  readonly area: string;
  readonly on: boolean;
  /** The holder's open areas after the change, in grant order. */
  readonly resultingAreas: readonly string[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const who = holderPhrase(input.holder);
  const label = grantLabel(input.area);
  const summary = input.on ? `${who} can now work on ${label}.` : `${who} no longer works on ${label}.`;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "helper_grant_changed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("helper_grant_changed"),
    summary,
    payload: {
      organization_name: input.organizationName,
      holder: { kind: input.holder.kind, id: input.holder.id, name: input.holder.name || null },
      area: label,
      change: input.on ? "granted" : "ended",
      resulting_areas: input.resultingAreas.map(grantLabel),
    },
  };
}

/** Someone joined or left a committee, or their role on it changed. */
export function buildCommitteeMemberEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly team: { readonly id: string; readonly name: string };
  readonly member: { readonly memberId: string | null; readonly name: string };
  readonly change: "joined" | "left" | "role";
  readonly role: "member" | "lead";
  /** The committee's open areas, which the member gains or loses with it. */
  readonly areas: readonly string[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const who = input.member.name || "A member";
  const team = committeePhrase(input.team.name);
  const with_ = input.areas.length ? ` (${areaList(input.areas)})` : "";
  const summary =
    input.change === "joined"
      ? `${who} joined ${team}${input.role === "lead" ? " as its lead" : ""}${with_}.`
      : input.change === "left"
        ? `${who} left ${team}${with_}.`
        : input.role === "lead"
          ? `${who} became the lead of ${team}.`
          : `${who} is no longer the lead of ${team}.`;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "committee_member_changed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("committee_member_changed"),
    summary,
    payload: {
      organization_name: input.organizationName,
      team: { id: input.team.id, name: input.team.name || null },
      member: { member_id: input.member.memberId, name: input.member.name || null },
      change: input.change,
      role: input.role,
      areas: input.areas.map(grantLabel),
    },
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * document_published
 * ────────────────────────────────────────────────────────────────────────── */

export interface DocumentSubject {
  readonly documentId: string;
  /** The title as it read when it was published — the row it came from may be renamed later. */
  readonly title: string;
  readonly categoryName?: string | null;
  /** The stored file's name, so the entry still identifies the artefact after a retitle. */
  readonly fileName?: string | null;
}

/** The statuses `hoa_documents.status` actually carries. */
export type DocumentStatus = "draft" | "published" | "archived";

/**
 * Was this a publish at all?
 *
 * `draft → published` and `archived → published` both are: in each case a
 * document that the community could not read became one it can. `published →
 * published` is not — re-saving a published document changes its metadata, and
 * a library that logs every retitle is one nobody scrolls.
 */
export function isPublishTransition(
  previousStatus: string | null | undefined,
  nextStatus: string | null | undefined
): boolean {
  return String(nextStatus ?? "") === "published" && String(previousStatus ?? "") !== "published";
}

/**
 * The entry for a document entering the community's library.
 *
 * Owner-visible from the catalogue: what governs a community is the community's
 * to read, and "which version of the rules applied in March" is one of the
 * questions an association most often has to answer from a cold start years
 * later. That is why the title and the file name are both denormalized here —
 * an entry has to identify the artefact after the row has been renamed, moved
 * to another category, or deleted outright.
 *
 * **Publishing is the outcome; a draft save is not.** Nothing is written while a
 * document sits in draft, however many times it is edited — see the header of
 * `./entry` for why deliberation stays out of the record. Un-publishing is not
 * recorded here either: it is not this builder's transition, and if it ever
 * becomes record it deserves its own event type rather than a second meaning
 * for this one.
 *
 * Returns `null` when the document was already published.
 */
export function buildDocumentPublishedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly document: DocumentSubject;
  readonly previousStatus: string | null | undefined;
  readonly nextStatus?: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  const nextStatus = input.nextStatus ?? "published";
  if (!isPublishTransition(input.previousStatus, nextStatus)) return null;

  const title =
    input.document.title?.trim() || input.document.fileName?.trim() || "An untitled document";
  const category = input.document.categoryName?.trim() || null;

  // "Restored" rather than "published" when it comes back from the archive: the
  // community saw this document before, and a board reading the feed should not
  // have to work out from two entries that it is the same document twice.
  const verb = String(input.previousStatus ?? "") === "archived" ? "restored to" : "published to";
  const where = category ? `the document library under ${category}` : "the document library";

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "document_published",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("document_published"),
    summary: `${title} was ${verb} ${where}.`,
    payload: {
      organization_name: input.organizationName,
      document_id: input.document.documentId,
      title,
      category,
      file_name: input.document.fileName ?? null,
      previous_status: input.previousStatus ?? null,
    },
  };
}


/* ─────────────────────────────────────────────────────────────────────────────
 * poll_closed
 * ────────────────────────────────────────────────────────────────────────── */

export interface PollOptionTally {
  readonly optionId: string;
  readonly label: string;
  readonly count: number;
}

export interface PollTally {
  /** In BALLOT order, not sorted by count — the payload should read like the ballot did. */
  readonly results: readonly PollOptionTally[];
  /** Votes cast. On a multiple-choice poll this exceeds the number of people. */
  readonly votesCast: number;
  /** Distinct people who voted. Counted, never named. */
  readonly voters: number;
}

/** The options with the highest count — more than one when the vote tied. */
export function pollLeaders(tally: PollTally): readonly PollOptionTally[] {
  const top = tally.results.reduce((max, r) => Math.max(max, r.count), 0);
  if (top <= 0) return [];
  return tally.results.filter((r) => r.count === top);
}

/**
 * The entry for a vote reaching its outcome.
 *
 * **The tally, never the ballot.** This builder takes counts, and there is
 * deliberately no shape in which a voter's identity could reach it — not even
 * for a poll whose `is_anonymous` flag is off, where the app shows names while
 * voting is live. A permanent, owner-visible record of how each neighbour voted
 * on the pet policy is precisely the artefact that makes a community stop using
 * the product to decide anything. The outcome is the community's record; the
 * ballot is not.
 *
 * Owner-visible from the catalogue: a decision the community made is the
 * community's to read.
 *
 * Only `open → closed` is an outcome. Closing a draft that was never put to the
 * community changes nothing that happened to it, and returns `null` — as does
 * closing a poll that was already closed.
 */
export function buildPollClosedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly poll: {
    readonly pollId: string;
    readonly title: string;
    readonly allowMultiple?: boolean | null;
    readonly closesAt?: string | null;
  };
  readonly previousStatus: string | null | undefined;
  readonly tally: PollTally;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  if (String(input.previousStatus ?? "") !== "open") return null;

  const title = input.poll.title?.trim() || "An untitled vote";
  const leaders = pollLeaders(input.tally);
  const votes = input.tally.votesCast;

  // Three honest endings, and "nobody voted" is one of them. A poll that closed
  // with no votes is a fact about the community worth keeping, not a row to skip.
  let outcome: string;
  if (!leaders.length) {
    outcome = "closed with no votes cast";
  } else if (leaders.length > 1) {
    const names = leaders.map((l) => l.label);
    const tied = `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    outcome = `closed in a tie between ${tied}, at ${leaders[0]!.count} ${
      leaders[0]!.count === 1 ? "vote" : "votes"
    } each`;
  } else {
    outcome = `closed with ${leaders[0]!.label} ahead at ${leaders[0]!.count} of ${votes} ${
      votes === 1 ? "vote" : "votes"
    }`;
  }

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "poll_closed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("poll_closed"),
    summary: `“${title}” ${outcome}.`,
    payload: {
      organization_name: input.organizationName,
      poll_id: input.poll.pollId,
      title,
      // The full tally in ballot order, so a reader can check the arithmetic
      // rather than take the summary's word for the winner.
      results: input.tally.results.map((r) => ({ option: r.label, votes: r.count })),
      outcome: leaders.length === 1 ? leaders[0]!.label : null,
      tied: leaders.length > 1 ? leaders.map((l) => l.label) : null,
      votes_cast: votes,
      voters: input.tally.voters,
      multiple_choice: input.poll.allowMultiple === true,
      closed_scheduled_for: input.poll.closesAt ?? null,
    },
  };
}


/* ─────────────────────────────────────────────────────────────────────────────
 * poll_reopened
 * ────────────────────────────────────────────────────────────────────────── */

/** "Yes and No", "Yes, No and Abstain" — a list a sentence can hold. */
function joinLabels(labels: readonly string[]): string {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/**
 * The entry for a closed vote being opened again.
 *
 * **Why this exists at all.** `poll_closed` writes an owner-visible row saying
 * the community decided something. Reopening the poll sets that outcome aside
 * and lets the ballot change — and until this builder existed, it did so
 * silently, leaving a permanent record that asserted a decision the community
 * no longer holds. That is the same failure `ai_action_undone` was added to
 * prevent, and the same one Pillar B exists to close: a record that is
 * technically true and materially misleading is worse than no record, because
 * a board will cite it.
 *
 * **It carries the result that was set aside**, not just the fact of reopening.
 * An entry has to be readable without this codebase and after the source row is
 * gone — and the interesting question a year later is not "was it reopened" but
 * "what did it say before it was". Same tally shape as the close, so the same
 * guarantee holds: counts in ballot order, never a voter.
 *
 * Only `closed → open` is a correction. Opening a DRAFT is putting a question
 * to the community for the first time, which un-decides nothing and returns
 * `null`; so does reopening a poll that was already open.
 */
export function buildPollReopenedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly poll: {
    readonly pollId: string;
    readonly title: string;
    readonly allowMultiple?: boolean | null;
    readonly closesAt?: string | null;
  };
  readonly previousStatus: string | null | undefined;
  /** The tally as it stood at the moment of reopening — the result being set aside. */
  readonly tally: PollTally;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  if (String(input.previousStatus ?? "") !== "closed") return null;

  const title = input.poll.title?.trim() || "An untitled vote";
  const leaders = pollLeaders(input.tally);
  const votes = input.tally.votesCast;

  let stood: string;
  if (!leaders.length) {
    stood = "no votes had been cast";
  } else if (leaders.length > 1) {
    stood = `the vote was tied between ${joinLabels(leaders.map((l) => l.label))} at ${
      leaders[0]!.count
    } ${leaders[0]!.count === 1 ? "vote" : "votes"} each`;
  } else {
    stood = `${leaders[0]!.label} was ahead at ${leaders[0]!.count} of ${votes} ${
      votes === 1 ? "vote" : "votes"
    }`;
  }

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "poll_reopened",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("poll_reopened"),
    summary: `“${title}” was reopened for voting after being closed — ${stood}.`,
    payload: {
      organization_name: input.organizationName,
      poll_id: input.poll.pollId,
      title,
      // The result being set aside, in ballot order, so the correction can be
      // read against the close it corrects without holding both rows.
      set_aside_results: input.tally.results.map((r) => ({ option: r.label, votes: r.count })),
      set_aside_outcome: leaders.length === 1 ? leaders[0]!.label : null,
      set_aside_tied: leaders.length > 1 ? leaders.map((l) => l.label) : null,
      votes_cast: votes,
      voters: input.tally.voters,
      multiple_choice: input.poll.allowMultiple === true,
      previous_status: "closed",
    },
  };
}


/* ─────────────────────────────────────────────────────────────────────────────
 * ballot_closed
 * ────────────────────────────────────────────────────────────────────────── */

/** One option of a closed ballot, in ballot order: how many units chose it and what they weighed. */
export interface BallotOptionTally {
  readonly label: string;
  readonly units: number;
  readonly weight: number;
}

/**
 * The entry for a ballot closing (docs/spec-decisions.md, "Closing and the
 * outcome"): by hand or at its deadline, with the outcome `decideOutcome` gave.
 *
 * **Counts and weights only.** The same guarantee as `buildPollClosedEntry`:
 * there is no shape here in which a unit's choice or a voter could arrive. The
 * tally is per option, in ballot order; turnout is how many units (and how much
 * weight) voted out of the frozen eligibility list.
 *
 * A closed ballot is never reopened, so this row is final. Only `open → closed`
 * is an outcome: anything else returns null.
 */
export function buildBallotClosedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly ballot: {
    readonly pollId: string;
    readonly title: string;
    readonly closesAt?: string | null;
    readonly weighting: "unit" | "percentage";
    readonly eligibleUnits: number;
    readonly eligibleWeight: number;
    readonly quorumPercent: number | null;
    readonly thresholdPercent: number | null;
    readonly thresholdBase: "votes_cast" | "eligible";
  };
  readonly previousStatus: string | null | undefined;
  /** In ballot order. */
  readonly results: readonly BallotOptionTally[];
  readonly unitsVoted: number;
  readonly weightVoted: number;
  readonly outcome: {
    readonly outcome: "chosen" | "tied" | "not_passed" | "no_quorum" | "no_votes";
    readonly sentence: string;
    readonly quorumMet: boolean | null;
    readonly chosen: string | null;
    readonly leaders: readonly string[];
  };
  /** `deadline`: the auto-close at `closes_at`; `hand`: someone who runs decisions closed it. */
  readonly closedBy: "deadline" | "hand";
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  if (String(input.previousStatus ?? "") !== "open") return null;

  const b = input.ballot;
  const title = b.title?.trim() || "An untitled ballot";
  const o = input.outcome;

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "ballot_closed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("ballot_closed"),
    summary: `Ballot “${title}” closed${input.closedBy === "deadline" ? " at its deadline" : ""}. ${o.sentence}.`,
    payload: {
      organization_name: input.organizationName,
      poll_id: b.pollId,
      title,
      // Ballot order, so a reader can redo the arithmetic.
      results: input.results.map((r) => ({ option: r.label, units: r.units, weight: r.weight })),
      units_voted: input.unitsVoted,
      weight_voted: input.weightVoted,
      eligible_units: b.eligibleUnits,
      eligible_weight: b.eligibleWeight,
      weighting: b.weighting,
      quorum_percent: b.quorumPercent,
      quorum_met: o.quorumMet,
      threshold_percent: b.thresholdPercent,
      threshold_base: b.thresholdBase,
      outcome: o.outcome,
      chosen: o.chosen,
      tied: o.outcome === "tied" ? [...o.leaders] : null,
      outcome_sentence: o.sentence,
      closed_by: input.closedBy,
      closed_scheduled_for: b.closesAt ?? null,
    },
  };
}


/* ─────────────────────────────────────────────────────────────────────────────
 * ballot_extended
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * The entry for an open ballot's deadline moving later (docs/spec-decisions.md,
 * "Rich options" › Editing). A deadline is never moved earlier, and only a
 * ballot's move is recorded: its deadline is when the community's binding
 * vote ends, so a later one is something a unit owner may need to prove was
 * announced. No tally and no turnout: the ballot is still open, and its
 * counts stay hidden until it closes.
 */
export function buildBallotExtendedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly ballot: { readonly pollId: string; readonly title: string };
  readonly from: string;
  readonly to: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  const from = new Date(input.from);
  const to = new Date(input.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to.getTime() <= from.getTime()) return null;
  const title = input.ballot.title?.trim() || "An untitled ballot";
  const day = (d: Date) =>
    d.toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "ballot_extended",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("ballot_extended"),
    summary: `The deadline of ballot “${title}” moved from ${day(from)} to ${day(to)}.`,
    payload: {
      organization_name: input.organizationName,
      poll_id: input.ballot.pollId,
      title,
      previous_closes_at: from.toISOString(),
      closes_at: to.toISOString(),
    },
  };
}


/* ─────────────────────────────────────────────────────────────────────────────
 * idea_approved · idea_declined · idea_done (idea_reconsidered below)
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * An idea, as the ledger may carry it. There is deliberately no author here,
 * not even an optional one: the ledger is permanent and owner-visible, and
 * who suggested something the board then decided is not the community's
 * record (docs/spec-ideas.md, "The ledger"). The builder copies only these
 * keys, so a caller that hands over a whole row cannot leak `user_created`.
 */
export interface IdeaLedgerSubject {
  readonly ideaId: string;
  readonly title: string;
  /** The category's label; null shows as Other. */
  readonly category: string | null;
  readonly supportCount: number;
  readonly decision: { readonly id: string; readonly title: string } | null;
  readonly project: { readonly id: string; readonly title: string } | null;
}

const IDEA_OUTCOME_WORDS = { approved: "approved", declined: "declined", done: "done" } as const;

/**
 * The entry for an idea reaching an outcome: approved, declined or done.
 * Anything else (submitted, under review, voting, an unknown status, or a move
 * the table refuses) returns null; the idea's own history keeps those.
 *
 * **A reversal** (approved → declined, done → approved) writes the new
 * status's entry carrying the outcome it replaces, as `poll_reopened` carries
 * the result it sets aside: a ledger that said "approved" and never mentions
 * the board changing its mind would be technically true and misleading.
 *
 * The actor is whoever changed the status (someone who runs ideas), never the
 * idea's author.
 */
export function buildIdeaOutcomeEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly idea: IdeaLedgerSubject;
  readonly from: string | null | undefined;
  readonly to: string | null | undefined;
  readonly note: string | null | undefined;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
  /**
   * The outcome being replaced, as the idea carried it before this change: its
   * status note and when it was set. Copied into the payload on a reversal and
   * on `idea_reconsidered`, so the correction names what it sets aside.
   */
  readonly previous?: { readonly note: string | null | undefined; readonly at: string | null | undefined } | null;
}): LedgerEntry | null {
  const outcome = ideaLedgerOutcome(input.from, input.to);
  if (!outcome) return null;
  if (outcome.eventType === "idea_reconsidered") return buildIdeaReconsideredEntry(input);
  const to = input.to as keyof typeof IDEA_OUTCOME_WORDS;

  const i = input.idea;
  const title = i.title?.trim() || "An untitled idea";
  const note = input.note?.trim() || null;
  const support = Math.max(0, Math.trunc(Number(i.supportCount) || 0));

  let summary: string;
  if (outcome.replaces) {
    summary = `Idea “${title}” was marked ${IDEA_OUTCOME_WORDS[to]}, replacing ${IDEA_OUTCOME_WORDS[outcome.replaces]}`;
  } else if (to === "declined") {
    summary = `Idea “${title}” is not going ahead`;
  } else {
    summary = `Idea “${title}” was ${to === "done" ? "marked done" : "approved"}`;
  }
  summary += note ? `: ${note}` : ".";
  if (note && !/[.!?…]$/.test(note)) summary += ".";

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: outcome.eventType,
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor(outcome.eventType),
    summary,
    payload: {
      organization_name: input.organizationName,
      idea_id: i.ideaId,
      title,
      category: i.category?.trim() || "Other",
      status: to,
      previous_status: String(input.from),
      replaces: outcome.replaces,
      note,
      decision_id: i.decision?.id ?? null,
      decision_title: i.decision?.title ?? null,
      project_id: i.project?.id ?? null,
      project_title: i.project?.title ?? null,
      support_count: support,
      ...(outcome.replaces ? setAsidePayload(input.previous) : {}),
    },
  };
}

/** What a correction sets aside: the replaced outcome's note and time. */
function setAsidePayload(previous: { readonly note: string | null | undefined; readonly at: string | null | undefined } | null | undefined) {
  return { replaced_note: previous?.note?.trim() || null, replaced_at: previous?.at || null };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * idea_reconsidered
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * The entry for a declined idea taken back under review (Decided 9): it
 * corrects the `idea_declined` row, naming the outcome it sets aside (status
 * `declined`, the decline's note and time), as `poll_reopened` names the
 * result it sets aside. Any other move returns null. Never the author: the
 * same IdeaLedgerSubject, copied key by key.
 */
export function buildIdeaReconsideredEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly idea: IdeaLedgerSubject;
  readonly from: string | null | undefined;
  readonly to: string | null | undefined;
  readonly note: string | null | undefined;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
  readonly previous?: { readonly note: string | null | undefined; readonly at: string | null | undefined } | null;
}): LedgerEntry | null {
  const outcome = ideaLedgerOutcome(input.from, input.to);
  if (outcome?.eventType !== "idea_reconsidered") return null;
  const i = input.idea;
  const title = i.title?.trim() || "An untitled idea";
  const note = input.note?.trim() || null;
  const support = Math.max(0, Math.trunc(Number(i.supportCount) || 0));
  let summary = `Idea “${title}” is back under review, setting aside the decision not to go ahead`;
  summary += note ? `: ${note}` : ".";
  if (note && !/[.!?…]$/.test(note)) summary += ".";

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "idea_reconsidered",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("idea_reconsidered"),
    summary,
    payload: {
      organization_name: input.organizationName,
      idea_id: i.ideaId,
      title,
      category: i.category?.trim() || "Other",
      status: "under_review",
      previous_status: "declined",
      replaces: "declined",
      note,
      decision_id: i.decision?.id ?? null,
      decision_title: i.decision?.title ?? null,
      project_id: i.project?.id ?? null,
      project_title: i.project?.title ?? null,
      support_count: support,
      ...setAsidePayload(input.previous),
    },
  };
}


/* ─────────────────────────────────────────────────────────────────────────────
 * expense_recorded
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * A money value as a number, whatever the database handed us.
 *
 * **Directus serializes `decimal` columns as strings** ("2400.00"), and
 * `payment_expenses.amount` is one. A string reaching a formatter renders
 * "$NaN" into a permanent record — the same class of bug that made the Reports
 * tab quietly show $0.00. Coerced here, at the boundary, exactly as
 * `core/shared/reporting/ledger.ts` does it.
 */
export function toLedgerAmount(value: unknown): number {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? n : 0;
}

/** US dollars, for a sentence. The ledger stores the raw number alongside it. */
export function formatMoney(value: unknown, currency = "USD"): string {
  const amount = toLedgerAmount(value);
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: (currency || "USD").toUpperCase(),
    }).format(amount);
  } catch {
    // An unrecognised currency code must not stop an entry being written.
    return `${amount.toFixed(2)} ${(currency || "USD").toUpperCase()}`;
  }
}

export interface ExpenseSubject {
  readonly expenseId: string;
  readonly title: string;
  /** Who was paid. Named, because a vendor is not a household. */
  readonly vendor?: string | null;
  readonly categoryLabel?: string | null;
  readonly amount: unknown;
  readonly currency?: string | null;
  readonly paidDate?: string | null;
  readonly projectName?: string | null;
}

/**
 * The entry for community money going out.
 *
 * Owner-visible from the catalogue, and this is the direction that matters:
 * where the dues went is the question owners most often cannot get answered,
 * and VISION's Pillar B promises they can. An expense names a VENDOR, which is
 * a business the community paid — not a household. That asymmetry is the whole
 * reason this event and `payment_recorded` have different defaults.
 *
 * **Paid is the outcome.** A draft expense is someone typing, and an approved
 * one is a decision to spend that has not yet moved any money. The entry is
 * written when the money left, so the ledger's money category answers "what did
 * this community spend" rather than "what did it consider spending".
 *
 * Returns `null` when the expense was already paid — re-saving a paid expense
 * corrects a typo; it does not spend the money twice.
 */
export function buildExpenseRecordedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly expense: ExpenseSubject;
  readonly previousStatus: string | null | undefined;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
  /** Who approved it, "Jane Doe (President)", when its approval was met first. */
  readonly approvedBy?: readonly string[];
  /** Who recorded it paid. */
  readonly paidBy?: string | null;
  /** The check number or transfer reference. */
  readonly paidReference?: string | null;
  /** Recorded paid before its approval was met (docs/spec-money-approvals.md). */
  readonly paidWithoutApproval?: boolean;
}): LedgerEntry | null {
  if (String(input.previousStatus ?? "") === "paid") return null;

  const e = input.expense;
  const amount = toLedgerAmount(e.amount);
  const money = formatMoney(amount, e.currency ?? "USD");
  const title = e.title?.trim() || "an unnamed expense";
  const vendor = e.vendor?.trim() || null;
  const category = e.categoryLabel?.trim() || null;

  const tail = category ? `${title} (${category})` : title;
  // Paid before approval stays in the sentence for good: the approval can
  // follow, but the money went out first, and the record says so.
  const end = input.paidWithoutApproval ? " before it was approved." : ".";
  const summary = vendor
    ? `${vendor} was paid ${money} for ${tail}${end}`
    : `${money} was paid for ${tail}${end}`;

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "expense_recorded",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("expense_recorded"),
    summary,
    payload: {
      organization_name: input.organizationName,
      expense_id: e.expenseId,
      title,
      vendor,
      category,
      // The number as well as the sentence: a reader adding up a year of
      // spending should not have to parse "$2,400.00" back out of prose.
      amount,
      currency: (e.currency || "USD").toUpperCase(),
      paid_date: e.paidDate ?? null,
      project: e.projectName ?? null,
      previous_status: input.previousStatus ?? null,
      approved_by: [...(input.approvedBy ?? [])],
      paid_by: input.paidBy ?? null,
      paid_reference: input.paidReference ?? null,
      paid_without_approval: input.paidWithoutApproval === true,
    },
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Money approvals (docs/spec-money-approvals.md)
 * ────────────────────────────────────────────────────────────────────────── */

/** "$2,400.00 to Acme Roofing for gutter repair": what an approval is about. */
export function expensePhrase(e: Pick<ExpenseSubject, "title" | "vendor" | "amount" | "currency">): string {
  const money = formatMoney(toLedgerAmount(e.amount), e.currency ?? "USD");
  const title = e.title?.trim() || "an unnamed expense";
  const vendor = e.vendor?.trim() || null;
  return vendor ? `${money} to ${vendor} for ${title}` : `${money} for ${title}`;
}

/** "Jane Doe (President)", or the name alone when the office is unknown. */
export function nameWithOffice(name: string, officeLabel: string | null | undefined): string {
  const office = officeLabel?.trim();
  return office ? `${name} (${office})` : name;
}

/** Joins names as a sentence does: "A", "A and B", "A, B and C". */
function andList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function expensePayload(e: ExpenseSubject, organizationName: string | null) {
  return {
    organization_name: organizationName,
    expense_id: e.expenseId,
    title: e.title?.trim() || null,
    vendor: e.vendor?.trim() || null,
    amount: toLedgerAmount(e.amount),
    currency: (e.currency || "USD").toUpperCase(),
  };
}

export type MoneyApprovalKind = "spend" | "void" | "waive" | "move" | "transfer" | "opening" | "credit" | "refund" | "plan";

/** A fund transfer as a ledger subject (docs/spec-funds.md §2). */
export interface TransferSubject {
  readonly transferId: string;
  readonly fromName: string;
  readonly toName: string;
  readonly amount: unknown;
  readonly reason: string;
  /** `bank_move`: a fund's own money changes banks (bank-move.ts). Absent: a fund move. */
  readonly kind?: string | null;
}

/** What the money moves between: "funds", or for a bank move "banks". */
export const transferBetween = (t: { readonly kind?: string | null }): string => (isBankMove(t) ? "banks" : "funds");

/** "$5,000.00 from Operating to Reserve", for a decision or a notice. */
export const transferPhrase = (t: TransferSubject): string => `${formatMoney(toLedgerAmount(t.amount))} from ${t.fromName} to ${t.toName}`;

/**
 * An owner charge, as a waiver names it. It names a household, so every
 * entry and notice that carries one is the board's (`payment_recorded`).
 */
export interface ChargeSubject {
  readonly chargeId: string;
  readonly title: string;
  readonly amount: unknown;
  /** What is still owed: the part a waiver gives up. */
  readonly amountRemaining?: unknown;
  readonly currency?: string | null;
  readonly memberId?: string | null;
  /** The household's name as it reads now. */
  readonly memberName?: string | null;
  /**
   * A waiver's cut, when it asks to waive only part (a partial waiver,
   * docs/spec-charge-corrections.md). Absent: all that remains.
   */
  readonly waiveAmount?: unknown;
  /** A full waiver's unpaid late fees, which it takes with it. */
  readonly lateFeesTotal?: unknown;
  /** A move's household it goes to (docs/spec-charge-corrections.md, decision 3). */
  readonly moveToName?: string | null;
}

/** "a $300.00 charge for March dues from Bob Owner to Carol Eve": what a move is about. */
export function movePhrase(c: ChargeSubject): string {
  const money = formatMoney(toLedgerAmount(c.amount), c.currency ?? "USD");
  const title = c.title?.trim() || "an unnamed charge";
  const from = c.memberName?.trim() || "one household";
  const to = c.moveToName?.trim() || "another";
  return `a ${money} charge for ${title} from ${from} to ${to}`;
}

/** What a waiver gives up: the remainder when one is known, else the whole charge. */
export function chargeWaivedAmount(c: Pick<ChargeSubject, "amount" | "amountRemaining">): number {
  return c.amountRemaining == null ? toLedgerAmount(c.amount) : toLedgerAmount(c.amountRemaining);
}

/** "a $300.00 charge to Bob Owner for March dues": what a waiver is about. */
export function chargePhrase(c: Pick<ChargeSubject, "title" | "amount" | "currency" | "memberName">): string {
  const money = formatMoney(toLedgerAmount(c.amount), c.currency ?? "USD");
  const title = c.title?.trim() || "an unnamed charge";
  const who = c.memberName?.trim() || null;
  return who ? `a ${money} charge to ${who} for ${title}` : `a ${money} charge for ${title}`;
}

/**
 * What a waiver asks to give up: "$50.00 of a $300.00 charge to Bob Owner for
 * March dues" (partial), or "a $300.00 charge to Bob Owner for March dues and
 * its late fees ($25.00)" (all of it, late fees with it).
 */
export function waiverPhrase(c: ChargeSubject): string {
  const currency = c.currency ?? "USD";
  if (c.waiveAmount != null && c.waiveAmount !== "") return `${formatMoney(toLedgerAmount(c.waiveAmount), currency)} of ${chargePhrase(c)}`;
  const fees = toLedgerAmount(c.lateFeesTotal ?? 0);
  return fees > 0 ? `${chargePhrase(c)} and its late fees (${formatMoney(fees, currency)})` : chargePhrase(c);
}

function chargePayload(c: ChargeSubject, organizationName: string | null) {
  return {
    organization_name: organizationName,
    charge_id: c.chargeId,
    title: c.title?.trim() || null,
    member_id: c.memberId ?? null,
    member_name: c.memberName?.trim() || null,
    charge_amount: toLedgerAmount(c.amount),
    amount: chargeWaivedAmount(c),
    currency: (c.currency || "USD").toUpperCase(),
  };
}

/**
 * One approve or reject. Board-only: it names who voted which way, which is
 * the board's business; owners see the outcome (`expense_approved`). A
 * waiver's subject is a charge, which names a household: board-only twice.
 */
export function buildMoneyDecisionEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly approvalId: string;
  readonly kind: MoneyApprovalKind;
  readonly round: number;
  /** A spend or void's expense. */
  readonly expense?: ExpenseSubject | null;
  /** A waiver's charge. */
  readonly charge?: ChargeSubject | null;
  /** A transfer's subject. */
  readonly transfer?: TransferSubject | null;
  /** An opening adjustment's phrase (opening.ts `openingPhraseOf`). */
  readonly opening?: { readonly adjustmentId: string; readonly phrase: string; readonly amount: number } | null;
  /** A credit's or a refund's phrase (approval-execute.ts `askedSubjectOf`, 4.4a). */
  readonly asked?: { readonly phrase: string; readonly amount: number; readonly memberId?: string | null; readonly transactionId?: string | null } | null;
  readonly decision: "approve" | "reject";
  /** The office label they held when they decided ("President"). */
  readonly officeLabel: string | null;
  readonly note?: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const who = nameWithOffice(input.actor.name, input.officeLabel);
  const verb = input.decision === "approve" ? "approved" : "rejected";
  const what =
    (input.kind === "credit" || input.kind === "refund" || input.kind === "plan") && input.asked
      ? `"${input.asked.phrase}"`
      : input.kind === "opening" && input.opening
      ? `the opening adjustment "${input.opening.phrase}"`
      : input.kind === "transfer" && input.transfer
      ? `moving ${transferPhrase(input.transfer)} between ${transferBetween(input.transfer)}`
      : input.kind === "waive" && input.charge
      ? `waiving ${waiverPhrase(input.charge)}`
      : input.kind === "move" && input.charge
        ? `moving ${movePhrase(input.charge)}`
      : input.kind === "void"
        ? `voiding ${expensePhrase(input.expense!)}`
        : expensePhrase(input.expense!);
  const note = input.note?.trim() || null;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "money_decision",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("money_decision"),
    summary: `${who} ${verb} ${what}.`,
    payload: {
      ...((input.kind === "credit" || input.kind === "refund" || input.kind === "plan") && input.asked
        ? {
            organization_name: input.organizationName,
            amount: input.asked.amount,
            ...(input.asked.memberId ? { member_id: input.asked.memberId } : {}),
            ...(input.asked.transactionId ? { transaction_id: input.asked.transactionId } : {}),
          }
        : input.kind === "opening" && input.opening
        ? { organization_name: input.organizationName, adjustment_id: input.opening.adjustmentId, amount: input.opening.amount }
        : input.kind === "transfer" && input.transfer
        ? {
            organization_name: input.organizationName,
            transfer_id: input.transfer.transferId,
            from_fund: input.transfer.fromName,
            to_fund: input.transfer.toName,
            amount: toLedgerAmount(input.transfer.amount),
            reason: input.transfer.reason,
            ...(isBankMove(input.transfer) ? { kind: "bank_move" } : {}),
          }
        : (input.kind === "waive" || input.kind === "move") && input.charge
          ? chargePayload(input.charge, input.organizationName)
          : expensePayload(input.expense!, input.organizationName)),
      approval_id: input.approvalId,
      kind: input.kind,
      round: input.round,
      decision: input.decision,
      office: input.officeLabel,
      note,
    },
  };
}

/**
 * A payment plan the board approved (docs/spec-payment-plans.md §3.5). Board
 * only: it names one household's debt.
 *
 *   "Unit 12's $1,236.40 was put on a payment plan of 6 monthly payments,
 *    approved by Pat Park (President) and Sam Lee (Secretary)."
 */
export function buildPaymentPlanApprovedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly approvalId: string;
  readonly planId: string;
  readonly unit: string;
  readonly memberId: string | null;
  readonly memberName: string | null;
  /** What was moved onto the plan, in dollars. */
  readonly amount: number;
  readonly installments: readonly { readonly n: number; readonly due: string; readonly cents: number }[];
  /** "Jane Doe (President)", in the order they approved. */
  readonly approvedBy: readonly string[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const by = input.approvedBy.length ? `, approved by ${andList(input.approvedBy)}` : "";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "payment_plan_approved",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("payment_plan_approved"),
    summary: `${input.unit}'s ${formatMoney(input.amount)} was put on a payment plan of ${input.installments.length} monthly payments${by}.`,
    payload: {
      organization_name: input.organizationName,
      plan_id: input.planId,
      approval_id: input.approvalId,
      member_id: input.memberId,
      member_name: input.memberName,
      amount: input.amount,
      installments: input.installments.map((i) => ({ n: i.n, due: i.due, amount: i.cents / 100 })),
      approved_by: [...input.approvedBy],
    },
  };
}

/** A spend approval met. Owner-visible, like the money going out. */
export function buildExpenseApprovedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly approvalId: string;
  readonly round: number;
  readonly expense: ExpenseSubject;
  /** "Jane Doe (President)", in the order they approved. */
  readonly approvedBy: readonly string[];
  /** It was already recorded paid: this approval ratifies it. */
  readonly ratified: boolean;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const by = input.approvedBy.length ? ` by ${andList(input.approvedBy)}` : "";
  const after = input.ratified ? ", after it was paid" : "";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "expense_approved",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("expense_approved"),
    summary: `${expensePhrase(input.expense)} was approved${by}${after}.`,
    payload: {
      ...expensePayload(input.expense, input.organizationName),
      approval_id: input.approvalId,
      round: input.round,
      approved_by: [...input.approvedBy],
      ratified: input.ratified,
    },
  };
}

/**
 * An expense voided. Owners see it when the expense had been approved or
 * paid, because they saw that; one that never got that far stays the board's.
 */
export function buildExpenseVoidedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly expense: ExpenseSubject;
  /** The status it had: "approved" and "paid" make the entry owner-visible. */
  readonly previousStatus: string;
  readonly reason: string;
  /** The void approval's id, when it took one; null when voided at once. */
  readonly approvalId: string | null;
  readonly approvedBy?: readonly string[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const reason = input.reason.trim();
  const wasOut = input.previousStatus === "approved" || input.previousStatus === "paid";
  const visibility: LedgerVisibility = wasOut ? "owners" : defaultVisibilityFor("expense_voided");
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "expense_voided",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility,
    summary: `${expensePhrase(input.expense)} was voided${reason ? `: ${reason}` : ""}${/[.!?]$/.test(reason) ? "" : "."}`,
    payload: {
      ...expensePayload(input.expense, input.organizationName),
      previous_status: input.previousStatus,
      reason,
      approval_id: input.approvalId,
      approved_by: [...(input.approvedBy ?? [])],
    },
  };
}


/**
 * A waiver met: the charge is cancelled, and the community gave up what was
 * still owed. Board-only, like `payment_recorded`: it names a household, and
 * a feed of whose charges were waived is the same risk as one of who paid.
 *
 *   "A $300.00 charge to Bob Owner for March dues was waived, approved by
 *    Pat Park (President) and Sam Lee (Secretary): Storm damage."
 *
 * When part was paid first, the sentence says what was given up: "The
 * remaining $200.00 of a $300.00 charge … was waived, …".
 */
export function buildChargeWaivedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly approvalId: string;
  readonly charge: ChargeSubject;
  readonly reason: string;
  /** "Jane Doe (President)", in the order they approved. */
  readonly approvedBy: readonly string[];
  /** A partial waiver: what it actually took off (the cut, or less if payments since left less). */
  readonly partial?: number | null;
  /** A full waiver's late fees, cancelled with it. */
  readonly lateFees?: readonly { readonly id: string; readonly amount: number }[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const c = input.charge;
  const currency = c.currency ?? "USD";
  const reason = input.reason.trim();
  const phrase = chargePhrase(c);
  const partial = input.partial ?? null;
  const waived = partial ?? chargeWaivedAmount(c);
  const whole = toLedgerAmount(c.amount);
  const lateFees = input.lateFees ?? [];
  const feesTotal = Math.round(lateFees.reduce((sum, f) => sum + f.amount, 0) * 100) / 100;
  const lead =
    partial != null
      ? `${formatMoney(partial, currency)} of ${phrase}`
      : waived < whole
        ? `The remaining ${formatMoney(waived, currency)} of ${phrase}`
        : `${phrase[0]!.toUpperCase()}${phrase.slice(1)}`;
  const fees = feesTotal > 0 ? ` with its late fees (${formatMoney(feesTotal, currency)})` : "";
  const by = input.approvedBy.length ? `, approved by ${andList(input.approvedBy)}` : "";
  const tail = reason ? `: ${reason}${/[.!?]$/.test(reason) ? "" : "."}` : ".";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "charge_waived",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("charge_waived"),
    summary: `${lead} was waived${fees}${by}${tail}`,
    payload: {
      ...chargePayload(c, input.organizationName),
      amount: waived,
      partial: partial != null,
      late_fees: lateFees.map((f) => ({ id: f.id, amount: f.amount })),
      approval_id: input.approvalId,
      approved_by: [...input.approvedBy],
      reason,
    },
  };
}

// ── Budget (docs/plan-finance-dashboard.md §5a) ─────────────────────────────

/** One line an adopted budget's edit changed. */
export interface BudgetLedgerChange {
  readonly kind: "income" | "expense";
  readonly category: string;
  /** The category as a person reads it. */
  readonly label: string;
  readonly from: number;
  readonly to: number;
  readonly fromMonths: readonly number[];
  readonly toMonths: readonly number[];
}

/**
 *   "Tess Treasurer changed the adopted 2027 Operating budget: The premium
 *    rose. Insurance $40,000.00 → $42,000.00."
 * The payload keeps each changed line's old figures, months and all.
 */
export function buildBudgetChangedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly budgetId: string;
  /** "2027", or "FY 2027 · Jul–Jun". */
  readonly yearLabel: string;
  readonly fundName: string;
  /** Owners may read this budget. */
  readonly ownerVisible: boolean;
  readonly reason: string;
  /** The day the budget changed, when that is not the day it was typed. */
  readonly changedOn?: string | null;
  readonly changes: readonly BudgetLedgerChange[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const reason = input.reason.trim();
  const said = input.changes.slice(0, 6).map((c) => {
    const name = c.kind === "income" ? `${c.label} (money in)` : c.label;
    return c.from === c.to ? `${name}: months moved` : `${name} ${formatMoney(c.from)} → ${formatMoney(c.to)}`;
  });
  const more = input.changes.length - said.length;
  if (more > 0) said.push(`and ${more} more`);
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "budget_changed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: input.ownerVisible ? "owners" : defaultVisibilityFor("budget_changed"),
    summary: `${input.actor.name} changed the adopted ${input.yearLabel} ${input.fundName} budget${input.changedOn ? `, as of ${formatDay(input.changedOn)}` : ""}: ${reason}${/[.!?]$/.test(reason) ? "" : "."} ${said.join("; ")}.`,
    payload: {
      organization_name: input.organizationName,
      budget_id: input.budgetId,
      year: input.yearLabel,
      fund_name: input.fundName,
      reason,
      ...(input.changedOn ? { changed_on: input.changedOn } : {}),
      changes: input.changes.map((c) => ({ kind: c.kind, category: c.category, from: c.from, to: c.to, from_months: [...c.fromMonths], to_months: [...c.toMonths] })),
    },
  };
}

// ── Monthly totals typed by the board (docs/spec-finance-dashboard.md §6) ───

type MonthFigure = { readonly kind: "income" | "expense"; readonly category: string; readonly fund: string | null };
export type MonthTotalsEvent =
  | { readonly kind: "published"; readonly month: string; readonly lines: ReadonlyArray<MonthFigure & { amount: number }>; readonly closingBalance: number; readonly open: boolean }
  | {
      readonly kind: "changed";
      readonly month: string;
      readonly reason: string;
      readonly changes: ReadonlyArray<MonthFigure & { label: string; from: number; to: number }>;
      readonly balance: { from: number; to: number };
      readonly newStatement: boolean;
    }
  | { readonly kind: "removed"; readonly month: string; readonly reason: string; readonly lines: ReadonlyArray<MonthFigure & { amount: number }>; readonly closingBalance: number }
  | { readonly kind: "source"; readonly month: string; readonly source: "recorded" | "typed"; readonly reason: string }
  | { readonly kind: "statement_access"; readonly month: string; readonly open: boolean };

const MONTH_EVENT = {
  published: "month_totals_published",
  changed: "month_totals_changed",
  removed: "month_totals_removed",
  source: "month_source_changed",
  statement_access: "month_statement_access_changed",
} as const;

/**
 *   "Tess Treasurer changed the typed totals for May 2027: A late bill. Utilities $900.00 → $1,100.00."
 * Always the board's only: an owner reads the figures on Finances, and no line
 * here tells them of a statement they may not open.
 */
export function buildMonthTotalsEntry(
  input: MonthTotalsEvent & { readonly organizationId: string; readonly organizationName: string | null; readonly actor: LedgerActor; readonly occurredAt: string }
): LedgerEntry {
  const { organizationId, organizationName, actor, occurredAt, kind, ...facts } = input;
  const who = actor.name;
  const said = (reason: string) => `${reason.trim()}${/[.!?]$/.test(reason.trim()) ? "" : "."}`;
  const month = "month" in input ? monthName(input.month) : "";
  let summary: string;
  if (input.kind === "published") summary = `${who} published typed totals for ${month}. ${input.open ? "Every member can open the bank statement." : "The bank statement is the board's only."}`;
  else if (input.kind === "removed") summary = `${who} removed the typed totals for ${month}: ${said(input.reason)}`;
  else if (input.kind === "source") summary = `${who} switched ${month} on Finances to ${input.source === "recorded" ? "recorded money" : "its typed figures"}: ${said(input.reason)}`;
  else if (input.kind === "statement_access") summary = `${who} ${input.open ? `let every member open the ${month} bank statement` : `closed the ${month} bank statement to everyone but the board`}.`;
  else {
    const parts = input.changes.slice(0, 6).map((c) => `${c.label} ${formatMoney(c.from)} → ${formatMoney(c.to)}`);
    if (input.changes.length > 6) parts.push(`and ${input.changes.length - 6} more`);
    if (input.balance.from !== input.balance.to) parts.push(`Closing balance ${formatMoney(input.balance.from)} → ${formatMoney(input.balance.to)}`);
    if (input.newStatement) parts.push("A new bank statement");
    summary = `${who} changed the typed totals for ${month}: ${said(input.reason)} ${parts.join("; ")}.`;
  }
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: organizationId,
    event_type: MONTH_EVENT[kind],
    occurred_at: occurredAt,
    actor_user: actor.userId,
    actor_name: actor.name,
    actor_email: actor.email,
    visibility: "board",
    summary,
    payload: { organization_name: organizationName, ...facts },
  };
}

/**
 *   "Tess Treasurer changed Landscaping — October (Green Thumb Lawn, $1,200.00) from Other to Landscaping and grounds."
 * Only labels change; the amount, fund and dates are the expense's own and are named here for the record.
 */
export function buildExpenseRetaggedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly expense: ExpenseSubject;
  readonly categoryFrom: string | null;
  readonly categoryTo: string | null;
  readonly vendorFrom: string | null;
  readonly vendorTo: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  const cat = input.categoryFrom !== input.categoryTo;
  const ven = (input.vendorFrom ?? null) !== (input.vendorTo ?? null);
  if (!cat && !ven) return null;
  const parts: string[] = [];
  if (cat) parts.push(`its category from ${input.categoryFrom ?? "none"} to ${input.categoryTo ?? "none"}`);
  if (ven) parts.push(`its vendor from ${input.vendorFrom ?? "none"} to ${input.vendorTo ?? "none"}`);
  const e = input.expense;
  const amount = toLedgerAmount(e.amount);
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "expense_retagged",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("expense_retagged"),
    summary: `${input.actor.name} changed ${parts.join(" and ")} on the paid expense ${e.title?.trim() || "an unnamed expense"} (${formatMoney(amount, e.currency ?? "USD")}).`,
    payload: {
      organization_name: input.organizationName,
      expense_id: e.expenseId,
      title: e.title?.trim() || null,
      amount,
      category_from: input.categoryFrom,
      category_to: input.categoryTo,
      vendor_from: input.vendorFrom ?? null,
      vendor_to: input.vendorTo ?? null,
    },
  };
}

/**
 * Vendors to tidy: one line for every expense that typed name was on.
 *   "Tess Treasurer set the vendor on 3 expenses typed as "acme roof" to Acme Roofing."
 */
export function buildExpensesTidiedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly typed: string;
  readonly vendorId: string;
  readonly vendorName: string;
  readonly expenseIds: readonly string[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const n = input.expenseIds.length;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "expense_retagged",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("expense_retagged"),
    summary: `${input.actor.name} set the vendor on ${n} ${n === 1 ? "expense" : "expenses"} typed as "${input.typed}" to ${input.vendorName}.`,
    payload: {
      organization_name: input.organizationName,
      expense_ids: [...input.expenseIds],
      vendor_from: input.typed,
      vendor_to: input.vendorName,
      vendor_id: input.vendorId,
    },
  };
}

/**
 *   "Tess Treasurer merged FPL into Florida Power & Light: 14 expenses, 12 bank rows and 2 names moved. FPL is now archived."
 */
export function buildVendorsMergedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly keepId: string;
  readonly keepName: string;
  readonly dropId: string;
  readonly dropName: string;
  /** What moved, by kind: expenses, bank rows, names, other. */
  readonly moved: Readonly<Record<string, number>>;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const n = (k: string, one: string, many: string) => {
    const v = input.moved[k] ?? 0;
    return v ? `${v} ${v === 1 ? one : many}` : null;
  };
  const said = [n("expenses", "expense", "expenses"), n("bank_rows", "bank row", "bank rows"), n("names", "name", "names"), n("other", "other record", "other records")].filter(Boolean);
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "vendors_merged",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("vendors_merged"),
    summary: `${input.actor.name} merged ${input.dropName} into ${input.keepName}${said.length ? `: ${said.join(", ")} moved` : ""}. ${input.dropName} is now archived.`,
    payload: {
      organization_name: input.organizationName,
      kept_vendor: input.keepId,
      kept_name: input.keepName,
      merged_vendor: input.dropId,
      merged_name: input.dropName,
      moved: { ...input.moved },
    },
  };
}

/** "Dec 1, 2026" for a "2026-12-01" day: the calendar day as written, no time zone. */
export function formatDay(day: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day ?? ""));
  if (!m) return String(day ?? "");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

/** One field of a charge an admin corrected (docs/spec-charge-corrections.md). */
export interface ChargeFieldChange {
  readonly field: "title" | "description" | "notes" | "amount" | "due_date";
  readonly from: string | number | null;
  readonly to: string | number | null;
}

const WORD_LABELS: Record<string, string> = { title: "title", description: "description", notes: "notes" };

/**
 * An admin corrected a charge without the board: raised it, renamed it, or
 * moved its date before it was due. Board-only: it names a household.
 *
 *   "Pat Park changed a $300.00 charge to Bob Diaz for March dues: amount
 *    $300.00 → $350.00, due date Dec 1, 2026 → Dec 15, 2026; edited the title."
 *
 * The phrase names the charge as it was. The words say only that they
 * changed; the payload keeps each field's before and after.
 */
export function buildChargeCorrectedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  /** The charge as it was, before the change. */
  readonly charge: ChargeSubject;
  readonly changes: readonly ChargeFieldChange[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const c = input.charge;
  const currency = c.currency ?? "USD";
  const parts: string[] = [];
  for (const ch of input.changes) {
    if (ch.field === "amount") parts.push(`amount ${formatMoney(ch.from, currency)} → ${formatMoney(ch.to, currency)}`);
    if (ch.field === "due_date") parts.push(`due date ${ch.from ? formatDay(String(ch.from)) : "none"} → ${formatDay(String(ch.to))}`);
  }
  const words = input.changes.filter((ch) => ch.field in WORD_LABELS).map((ch) => WORD_LABELS[ch.field]!);
  const edited = words.length ? `edited the ${andList(words)}` : "";
  const detail = [parts.join(", "), edited].filter(Boolean).join("; ");
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "charge_corrected",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("charge_corrected"),
    summary: `${input.actor.name} changed ${chargePhrase(c)}${detail ? `: ${detail}` : ""}.`,
    payload: {
      ...chargePayload(c, input.organizationName),
      changes: input.changes.map((ch) => ({ field: ch.field, from: ch.from, to: ch.to })),
    },
  };
}

/**
 * A charge withdrawn within 24 hours of being entered, before anything was
 * paid, reminded or charged late: no approval, so the Ledger is its check.
 * Board-only: it names a household.
 *
 *   "Pat Park withdrew a $300.00 charge to Bob Diaz for March dues, entered
 *    in error: Wrong month."
 */
export function buildChargeWithdrawnEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly charge: ChargeSubject;
  readonly reason: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const reason = input.reason.trim();
  const tail = reason ? `: ${reason}${/[.!?]$/.test(reason) ? "" : "."}` : ".";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "charge_withdrawn",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("charge_withdrawn"),
    summary: `${input.actor.name} withdrew ${chargePhrase(input.charge)}, entered in error${tail}`,
    payload: {
      ...chargePayload(input.charge, input.organizationName),
      amount: toLedgerAmount(input.charge.amount),
      reason,
    },
  };
}

/**
 * A move met: a charge entered against the wrong household now belongs to
 * the right one (docs/spec-charge-corrections.md, decision 3). Board-only: it
 * names two households.
 *
 *   "A $300.00 charge for March dues was moved from Bob Owner to Carol Eve,
 *    approved by Pat Park (President) and Sam Lee (Secretary): Wrong unit."
 *
 * Late fees cancelled with it: "…, and its late fees ($25.00) were canceled."
 */
export function buildChargeMovedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly approvalId: string;
  /** The charge as it was, with `moveToName`. */
  readonly charge: ChargeSubject;
  readonly toMemberId: string;
  readonly reason: string;
  readonly approvedBy: readonly string[];
  readonly lateFees?: readonly { readonly id: string; readonly amount: number }[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const c = input.charge;
  const currency = c.currency ?? "USD";
  const lateFees = input.lateFees ?? [];
  const feesTotal = Math.round(lateFees.reduce((sum, f) => sum + f.amount, 0) * 100) / 100;
  const by = input.approvedBy.length ? `, approved by ${andList(input.approvedBy)}` : "";
  const fees = feesTotal > 0 ? `, and its late fees (${formatMoney(feesTotal, currency)}) were canceled` : "";
  const reason = input.reason.trim();
  const tail = reason ? `: ${reason}${/[.!?]$/.test(reason) ? "" : "."}` : ".";
  const money = formatMoney(toLedgerAmount(c.amount), currency);
  const title = c.title?.trim() || "an unnamed charge";
  const from = c.memberName?.trim() || "one household";
  const to = c.moveToName?.trim() || "another";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "charge_moved",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("charge_moved"),
    summary: `A ${money} charge for ${title} was moved from ${from} to ${to}${by}${fees}${tail}`,
    payload: {
      ...chargePayload(c, input.organizationName),
      amount: toLedgerAmount(c.amount),
      to_member_id: input.toMemberId,
      to_member_name: c.moveToName?.trim() || null,
      late_fees: lateFees.map((f) => ({ id: f.id, amount: f.amount })),
      approval_id: input.approvalId,
      approved_by: [...input.approvedBy],
      reason,
    },
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * payment_recorded
 * ────────────────────────────────────────────────────────────────────────── */

/** How the money arrived. Kept, because "collected online" and "a manager ticked a box" are different facts. */
export type PaymentSource = "stripe" | "manual";

export interface PaymentSubject {
  readonly transactionId: string | null;
  readonly memberId: string | null;
  /** The household's name as it read when they paid. */
  readonly memberName: string | null;
  readonly unitLabel?: string | null;
  readonly amount: unknown;
  readonly currency?: string | null;
  /** What the payment was for — the charge's title, not a synthetic description. */
  readonly description?: string | null;
  /** "card", "us_bank_account", "offline". Deliberately NOT the last four digits. */
  readonly method?: string | null;
  /** The Stripe PaymentIntent id, or the manual reference. Offline (Phase 3): the check or confirmation number. */
  readonly reference?: string | null;
  /** Offline payments: the day it was received (`YYYY-MM-DD`). */
  readonly receivedOn?: string | null;
  /** Offline payments: the deposit it went into. */
  readonly deposit?: string | null;
  /**
   * Online: the processing fee in cents. On a payment it is the owner's fee, inside `amount` and
   * not applied to any charge; on a refund it is the part of `amount` that was the fee returned.
   */
  readonly feeCents?: number | null;
}

/** Why an offline payment was reversed (docs/spec-receivables.md §2). */
export type OfflineReversalReason = "returned" | "refund" | "entered_in_error";

/** "Check 1042", "Cash": how an offline payment reads at the start of a sentence. */
export function offlinePaymentPhrase(p: Pick<PaymentSubject, "method" | "reference">): string | null {
  if (!isOfflineMethod(p.method)) return null;
  const label = p.method === "other" ? "Payment" : METHOD_LABELS[p.method];
  const ref = p.reference?.trim();
  return ref ? `${label} ${ref}` : label;
}

/**
 * The entry for money arriving from one household.
 *
 * **Board-only, and this default must not be relaxed.** Every other money entry
 * describes the community; this one describes a neighbour. VISION's first named
 * risk to the entire product is a delinquency-shaming incident, and an
 * owner-visible feed of who paid what and when is the shortest path to one —
 * not because any single row is damning, but because the absence of a row is.
 * A ledger that shows nine neighbours paying in March publishes the tenth's
 * delinquency without ever mentioning them. The aggregate is owner-visible
 * through the reporting ledger; the individual payments are the board's.
 *
 * The card's last four digits are not recorded. They identify a person's
 * payment instrument and answer no question this record exists to answer.
 *
 * Only a succeeded payment for a positive amount is an outcome; a pending, a
 * failed, or a zero-amount intent returns `null`.
 */
export function buildPaymentRecordedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly payment: PaymentSubject;
  readonly status: string | null | undefined;
  readonly source: PaymentSource;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  if (String(input.status ?? "") !== "succeeded") return null;

  const p = input.payment;
  const amount = toLedgerAmount(p.amount);
  if (amount <= 0) return null;

  const money = formatMoney(amount, p.currency ?? "USD");
  const who = p.memberName?.trim() || p.unitLabel?.trim() || "A household";
  const description = p.description?.trim() || null;
  const forWhat = description ? ` toward ${description}` : "";
  const fee = input.source === "manual" ? 0 : Math.max(0, Number(p.feeCents) || 0) / 100;

  // A payment taken online and a payment a manager marked received are
  // different claims about the world, and the sentence says which it is.
  // An offline payment entered with its method (Phase 3) says how and when:
  // "Check 1042 for $350.00 from Nina Alvarez, received Dec 2, 2026."
  const offline = input.source === "manual" ? offlinePaymentPhrase(p) : null;
  const received = p.receivedOn ? `, received ${formatDay(p.receivedOn)}` : "";
  const summary = offline
    ? `${offline} for ${money} from ${who}${forWhat}${received}.`
    : input.source === "manual"
      ? `${who}'s payment of ${money} was recorded${forWhat}, received outside the app.`
      : `${who} paid ${money}${forWhat}${fee > 0 ? `, including a ${formatMoney(fee, p.currency ?? "USD")} processing fee` : ""}.`;

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "payment_recorded",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("payment_recorded"),
    summary,
    payload: {
      organization_name: input.organizationName,
      transaction_id: p.transactionId,
      member_id: p.memberId,
      member_name: p.memberName,
      unit: p.unitLabel ?? null,
      amount,
      currency: (p.currency || "USD").toUpperCase(),
      description,
      source: input.source,
      method: p.method ?? null,
      reference: p.reference ?? null,
      received_on: p.receivedOn ?? null,
      deposit: p.deposit ?? null,
      ...(fee > 0 ? { processing_fee: fee } : {}),
    },
  };
}


/**
 * Money received that nobody can name yet (spec-payments-desk §18.1). The same
 * board-only `payment_recorded` event, with no household to name.
 */
export function buildUnidentifiedPaymentEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly payment: Pick<PaymentSubject, "transactionId" | "amount" | "method" | "reference" | "receivedOn" | "deposit">;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  const p = input.payment;
  const entry = buildPaymentRecordedEntry({
    ...input,
    payment: { ...p, memberId: null, memberName: null, description: null, currency: "usd" },
    status: "succeeded",
    source: "manual",
  });
  if (!entry) return null;
  const money = formatMoney(entry.payload.amount as number, "USD");
  const received = p.receivedOn ? `, received ${formatDay(p.receivedOn)}` : "";
  const how = offlinePaymentPhrase(p as PaymentSubject);
  return { ...entry, summary: `${how ?? "A payment"} for ${money}${received}, from someone not named yet.`, payload: { ...entry.payload, unidentified: true } };
}

/** "Payment of $450.00 received Dec 3, 2026 assigned to Jane Smith by Pat Lee." */
export function buildPaymentAssignedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly payment: Pick<PaymentSubject, "transactionId" | "memberId" | "memberName" | "amount" | "method" | "reference" | "receivedOn" | "description">;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  const p = input.payment;
  const entry = buildPaymentRecordedEntry({ ...input, payment: { ...p, currency: "usd" }, status: "succeeded", source: "manual" });
  if (!entry) return null;
  const money = formatMoney(entry.payload.amount as number, "USD");
  const received = p.receivedOn ? ` received ${formatDay(p.receivedOn)}` : "";
  const who = p.memberName?.trim() || "a household";
  return {
    ...entry,
    summary: `Payment of ${money}${received} assigned to ${who} by ${input.actor.name ?? "an admin"}.`,
    payload: { ...entry.payload, assigned: true },
  };
}


/* ─────────────────────────────────────────────────────────────────────────────
 * payment_refunded
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * The entry for money going BACK to a household — a Stripe refund, in full or
 * in part, of a payment `payment_recorded` already wrote. Board-only, for the
 * same reason. `amount` is THIS refund (the delta), not the cumulative total,
 * so a ledger summed over a period reconciles; `fullyRefunded` says whether
 * anything of the original payment is left.
 *
 * A zero or negative amount returns `null`: that is a replayed webhook, not an
 * event.
 */
export function buildPaymentRefundedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly payment: PaymentSubject;
  readonly fullyRefunded: boolean;
  /** Absent reads `stripe`. `manual` is an offline reversal (Phase 3). */
  readonly source?: PaymentSource;
  /** Offline reversals: why. */
  readonly reason?: OfflineReversalReason | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  const p = input.payment;
  const amount = toLedgerAmount(p.amount);
  if (amount <= 0) return null;

  const money = formatMoney(amount, p.currency ?? "USD");
  const who = p.memberName?.trim() || p.unitLabel?.trim() || "a household";
  const description = p.description?.trim() || null;
  const forWhat = description ? ` (${description})` : "";
  const part = input.fullyRefunded ? "the payment in full" : "part of the payment";
  const refundedFee = (input.source ?? "stripe") === "manual" ? 0 : Math.max(0, Number(p.feeCents) || 0) / 100;
  const source: PaymentSource = input.source ?? "stripe";
  const offline = source === "manual" ? offlinePaymentPhrase(p) ?? "Payment" : null;
  let summary: string;
  if (offline && input.reason === "returned") summary = `${offline} from ${who}${forWhat} was returned: ${money} reversed, ${part}.`;
  else if (offline && input.reason === "entered_in_error") summary = `${offline} from ${who}${forWhat} was entered in error: ${money} reversed, ${part}.`;
  else if (offline) summary = `${money} was refunded to ${who}${forWhat} outside the app — ${part}.`;
  else summary = `${money} was refunded to ${who}${forWhat} — ${part}${refundedFee > 0 ? `, including the ${formatMoney(refundedFee, p.currency ?? "USD")} processing fee` : ""}.`;

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "payment_refunded",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("payment_refunded"),
    summary,
    payload: {
      organization_name: input.organizationName,
      transaction_id: p.transactionId,
      member_id: p.memberId,
      member_name: p.memberName,
      unit: p.unitLabel ?? null,
      amount,
      currency: (p.currency || "USD").toUpperCase(),
      description,
      fully_refunded: input.fullyRefunded,
      reference: p.reference ?? null,
      ...(refundedFee > 0 ? { processing_fee_refunded: refundedFee } : {}),
      ...(source === "manual"
        ? { source, reason: input.reason ?? null, method: p.method ?? null, received_on: p.receivedOn ?? null }
        : {}),
    },
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * deposit_closed
 * ────────────────────────────────────────────────────────────────────────── */

export interface DepositSubject {
  readonly depositId: string;
  /** The day it went to the bank. */
  readonly depositDate: string | null;
  /** The slip number. */
  readonly reference?: string | null;
}

/**
 * The entry for a deposit taken to the bank (docs/spec-receivables.md §2).
 * Board-only (the catalogue's default), and it never names a household: it
 * carries the count, the summed total and the bank's figure, nothing per
 * payment.
 *
 *   "Deposit of 12 payments, $4,310.00, closed Dec 4 (slip 88); the bank total is $20.00 less."
 */
export function buildDepositClosedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly deposit: DepositSubject;
  readonly totals: DepositTotals;
  readonly currency?: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const d = input.deposit;
  const t = input.totals;
  const dollars = (c: number | null) => (c == null ? null : Math.round(c) / 100);
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "deposit_closed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("deposit_closed"),
    summary: depositClosedSummary({ totals: t, depositDate: d.depositDate, reference: d.reference, currency: input.currency }),
    payload: {
      organization_name: input.organizationName,
      deposit_id: d.depositId,
      deposit_date: d.depositDate,
      reference: d.reference?.trim() || null,
      count: t.count,
      total: dollars(t.totalCents),
      bank_total: dollars(t.bankCents),
      difference: dollars(t.differenceCents),
      currency: (input.currency || "USD").toUpperCase(),
    },
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * ai_action_executed / ai_action_undone
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * AI actions whose CONTENT is board-internal, recorded board-only.
 *
 * The catalogue makes AI executions owner-visible, and that is right: "auditable
 * AI" is a slogan unless the community can see what the assistant did on its
 * behalf. But two action types carry board-internal content in their own title —
 * a board note's subject line, an internal comment — and an entry naming those
 * in an owner-visible feed would publish deliberation through the back door,
 * which is exactly the line drawn in the header of `./entry`.
 *
 * The narrowing is per action type and lives here rather than in the catalogue
 * because it is a property of the payload, not of the event: the SAME event type
 * is owner-visible for every other action the assistant takes.
 */
export const AI_ACTIONS_RECORDED_BOARD_ONLY: ReadonlySet<string> = new Set([
  "notify_board",
  "add_comment",
]);

export interface AiActionSubject {
  readonly actionId: string;
  /** Catalogue key: create_task, send_email, … */
  readonly actionType: string;
  /** The human one-line summary the approval card showed. */
  readonly title: string;
  readonly category?: string | null;
  readonly risk?: string | null;
  /** Reaches residents or the board. Outbound actions never auto-run. */
  readonly outbound?: boolean | null;
  readonly entityType?: string | null;
  readonly entityId?: string | null;
}

/** Who let it happen: a person, or the community's trust setting. */
export type AiApproval = "human" | "automatic";

function aiVisibility(actionType: string): LedgerVisibility {
  return AI_ACTIONS_RECORDED_BOARD_ONLY.has(actionType)
    ? "board"
    : defaultVisibilityFor("ai_action_executed");
}

/**
 * The entry for an AI action that actually ran.
 *
 * This is the writer that makes "auditable AI" a claim rather than a slogan.
 * Every other pillar of the ledger records what people did; this one records
 * what a machine did on a community's behalf, and it is the only evidence an
 * owner will ever have that the autonomy dial their board set is doing what
 * they were told it does.
 *
 * Two things it deliberately says out loud:
 *
 * - **Whether a person approved it, or the trust dial did.** "The assistant did
 *   this because your board allows it to" is a different sentence from "the
 *   assistant did this because Nina said yes", and a community reading a year of
 *   history is entitled to know which it was looking at.
 * - **What kind of action it was** — category, risk, and whether it reached
 *   anyone outside the office — so the record can be audited by shape and not
 *   only read one row at a time.
 *
 * Proposals, rejections and failures are NOT recorded here. A proposal is the
 * assistant thinking, a rejection is a human declining, and a failure changed
 * nothing about the community; the ai_actions queue holds all three for the
 * board's review screen. Only `executed` is an outcome.
 */
export function buildAiActionEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly action: AiActionSubject;
  readonly status: string | null | undefined;
  readonly approval: AiApproval;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  if (String(input.status ?? "") !== "executed") return null;

  const a = input.action;
  const title = a.title?.trim() || "an unnamed action";

  const summary =
    input.approval === "automatic"
      ? `An AI action ran automatically under the community's trust settings: ${title}.`
      : `${input.actor.name} approved an AI action: ${title}.`;

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "ai_action_executed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: aiVisibility(a.actionType),
    summary,
    payload: {
      organization_name: input.organizationName,
      action_id: a.actionId,
      action_type: a.actionType,
      title,
      category: a.category ?? null,
      risk: a.risk ?? null,
      outbound: a.outbound === true,
      approval: input.approval,
      entity_type: a.entityType ?? null,
      entity_id: a.entityId ?? null,
    },
  };
}

/**
 * The entry for an executed AI action being reversed.
 *
 * Written wherever the execution was written, and at the same visibility — an
 * undo that a reader cannot see turns the execution entry into a lie by
 * omission. This is the "corrections are new entries" rule applied to the one
 * actor that cannot be asked what it meant.
 */
export function buildAiActionUndoneEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly action: AiActionSubject;
  readonly undone: boolean;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry | null {
  // Nothing was reverted — an undo that found nothing to undo is not an event.
  if (!input.undone) return null;

  const a = input.action;
  const title = a.title?.trim() || "an unnamed action";

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "ai_action_undone",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: aiVisibility(a.actionType),
    summary: `${input.actor.name} undid an AI action: ${title}.`,
    payload: {
      organization_name: input.organizationName,
      action_id: a.actionId,
      action_type: a.actionType,
      title,
      entity_type: a.entityType ?? null,
      entity_id: a.entityId ?? null,
    },
  };
}


/* ─────────────────────────────────────────────────────────────────────────────
 * billing_run
 * ────────────────────────────────────────────────────────────────────────── */

export interface BillingRunCounts {
  /** Dues charges inserted from schedules. */
  readonly charges: number;
  readonly chargesAmount: unknown;
  readonly lateFees: number;
  readonly lateFeesAmount: unknown;
  /** Interest lines posted (4.9a). */
  readonly interest?: number;
  readonly interestAmount?: unknown;
  /** Autopay attempts made (succeeded + failed). */
  readonly autopayAttempted: number;
  readonly autopaySucceeded: number;
  readonly autopayAmount: unknown;
  readonly reminders: number;
}

/**
 * One entry per worker run per org, written only when the run did something.
 * A run that generated nothing is not an event; a nightly "nothing happened"
 * row would bury the ones that matter.
 *
 * The actor is the system: nobody with a session ran it.
 */
export function buildBillingRunEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly asOf: string;
  readonly counts: BillingRunCounts;
  readonly dryRun?: boolean;
  readonly occurredAt: string;
}): LedgerEntry | null {
  const c = input.counts;
  const total = c.charges + c.lateFees + (c.interest ?? 0) + c.autopayAttempted + c.reminders;
  if (total <= 0 || input.dryRun) return null;

  const parts: string[] = [];
  if (c.charges > 0) {
    parts.push(`generated ${c.charges} ${c.charges === 1 ? "charge" : "charges"} (${formatMoney(c.chargesAmount)})`);
  }
  if (c.lateFees > 0) {
    parts.push(`applied ${c.lateFees} late ${c.lateFees === 1 ? "fee" : "fees"} (${formatMoney(c.lateFeesAmount)})`);
  }
  if ((c.interest ?? 0) > 0) {
    parts.push(`posted ${c.interest} interest ${c.interest === 1 ? "line" : "lines"} (${formatMoney(c.interestAmount ?? 0)})`);
  }
  if (c.autopayAttempted > 0) {
    parts.push(
      `ran autopay for ${c.autopayAttempted} ${c.autopayAttempted === 1 ? "member" : "members"} (${c.autopaySucceeded} succeeded, ${formatMoney(c.autopayAmount)})`,
    );
  }
  if (c.reminders > 0) {
    parts.push(`sent ${c.reminders} ${c.reminders === 1 ? "reminder" : "reminders"}`);
  }

  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "billing_run",
    occurred_at: input.occurredAt,
    actor_user: null,
    actor_name: "Billing worker",
    actor_email: null,
    visibility: defaultVisibilityFor("billing_run"),
    summary: `Billing run for ${input.asOf}: ${parts.join(", ")}.`,
    payload: {
      organization_name: input.organizationName,
      as_of: input.asOf,
      charges: c.charges,
      charges_amount: toLedgerAmount(c.chargesAmount),
      late_fees: c.lateFees,
      late_fees_amount: toLedgerAmount(c.lateFeesAmount),
      autopay_attempted: c.autopayAttempted,
      autopay_succeeded: c.autopaySucceeded,
      autopay_amount: toLedgerAmount(c.autopayAmount),
      reminders: c.reminders,
    },
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * member_email_status_cleared
 * ────────────────────────────────────────────────────────────────────────── */

export interface EmailStatusClearedSubject {
  readonly memberId: string;
  readonly name: string;
  readonly email: string | null;
}

/**
 * An admin cleared a member's bounced address or community opt-out. The entry
 * keeps what was cleared — the bounce's reason, the opt-out's source and date —
 * because once the flag is gone that is the only copy of why it was set.
 */
export function buildEmailStatusClearedEntry(input: {
  readonly organizationId: string;
  readonly member: EmailStatusClearedSubject;
  readonly cleared: "bounced" | "opt_out";
  /** The state being cleared, as it stood: `{ reason, at }` or `{ source, at }`. */
  readonly previous: { readonly reason?: string | null; readonly source?: string | null; readonly at?: string | null };
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const who = input.member.name || input.member.email || "A member";
  const summary =
    input.cleared === "bounced"
      ? `${who}'s bounced email address was cleared; mail to it resumes.`
      : `${who} was put back on community email after opting out.`;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "member_email_status_cleared",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("member_email_status_cleared"),
    summary,
    payload: {
      member: { member_id: input.member.memberId, name: input.member.name || null, email: input.member.email },
      cleared: input.cleared,
      previous_reason: input.previous.reason ?? null,
      previous_source: input.previous.source ?? null,
      previous_at: input.previous.at ?? null,
    },
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * member_restricted, member_restriction_lifted (docs/spec-member-restrictions.md)
 * ────────────────────────────────────────────────────────────────────────── */

export interface RestrictedMemberSubject {
  readonly memberId: string;
  readonly name: string;
}

/**
 * An admin paused a member's posting, or lifted a pause early. The entry keeps
 * the dates and the note the member was shown; never the board's internal note.
 */
export function buildMemberRestrictionEntry(input: {
  readonly organizationId: string;
  readonly member: RestrictedMemberSubject;
  readonly change: "restricted" | "lifted";
  readonly startsAt: string;
  /** When posting resumes on its own; null = until lifted. */
  readonly endsAt: string | null;
  /** "until December 18, 2026" or "until the board lifts it" (restrictionUntil). */
  readonly until: string;
  readonly memberNote: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const who = input.member.name || "A member";
  const summary =
    input.change === "restricted" ? `${who}'s posting was paused ${input.until}.` : `${who}'s posting pause was lifted; they can post again.`;
  const event_type = input.change === "restricted" ? "member_restricted" : "member_restriction_lifted";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type,
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor(event_type),
    summary,
    payload: {
      member: { member_id: input.member.memberId, name: input.member.name || null },
      starts_at: input.startsAt,
      ends_at: input.endsAt,
      member_note: input.memberNote,
    },
  };
}

// ── Funds (docs/spec-funds.md §2, Community Ledger) ─────────────────────────

export interface FundSubject {
  readonly fundId: string;
  readonly name: string;
  readonly kind: string;
  readonly purpose?: string | null;
  /** Owners see the fund's entries only when this is true (Q1). */
  readonly ownerVisible: boolean;
}

const fundPayload = (f: FundSubject, organizationName: string | null) => ({
  organization_name: organizationName,
  fund_id: f.fundId,
  fund_name: f.name,
  kind: f.kind,
  purpose: f.purpose?.trim() || null,
  owner_visible: f.ownerVisible,
});

/** Owners for an owner-visible fund, else the catalogue's default (board). */
const fundVisibility = (eventType: string, ownerVisible: boolean): LedgerVisibility =>
  ownerVisible ? "owners" : defaultVisibilityFor(eventType);

/**
 *   "Ada Admin opened the Roof Reserve fund: for the 2030 re-roofing."
 */
export function buildFundOpenedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly fund: FundSubject;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const purpose = input.fund.purpose?.trim();
  const tail = purpose ? `: ${purpose}${/[.!?]$/.test(purpose) ? "" : "."}` : ".";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "fund_opened",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: fundVisibility("fund_opened", input.fund.ownerVisible),
    summary: `${input.actor.name} opened the ${input.fund.name} fund${tail}`,
    payload: fundPayload(input.fund, input.organizationName),
  };
}

/**
 *   "Ada Admin closed the Pool Assessment fund with $0.00 left."
 */
export function buildFundClosedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly fund: FundSubject;
  /** What the fund held when it closed. */
  readonly balance: unknown;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const balance = toLedgerAmount(input.balance);
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "fund_closed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: fundVisibility("fund_closed", input.fund.ownerVisible),
    summary: `${input.actor.name} closed the ${input.fund.name} fund with ${formatMoney(balance)} left.`,
    payload: { ...fundPayload(input.fund, input.organizationName), balance },
  };
}

/**
 *   "$5,000.00 moved from Operating to Reserve: Annual contribution. Approved by …"
 *   "$640.00 moved between banks, from Operating to Reserve: …"   (a bank move)
 * Owners see it only when both funds are owner-visible (Q1).
 */
export function buildFundTransferDoneEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly transferId: string;
  readonly from: FundSubject;
  readonly to: FundSubject;
  readonly amount: unknown;
  readonly reason: string;
  /** The transfer's `kind`. */
  readonly transferKind?: string | null;
  readonly approvedBy: readonly string[];
  readonly reference?: string | null;
  /** A bank-pair transfer: the day the bank shows it (the later of its two rows). */
  readonly seenAtBank?: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const amount = toLedgerAmount(input.amount);
  const reason = input.reason.trim();
  const bank = isBankMove({ kind: input.transferKind });
  const seen = input.seenAtBank ? `, seen at the bank on ${formatDay(input.seenAtBank)}` : "";
  const tail = reason ? `${seen}: ${reason}${/[.!?]$/.test(reason) ? "" : "."}` : `${seen}.`;
  const by = input.approvedBy.length ? ` Approved by ${andList(input.approvedBy)}.` : "";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "fund_transfer_done",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: fundVisibility("fund_transfer_done", input.from.ownerVisible && input.to.ownerVisible),
    summary: `${formatMoney(amount)} moved ${bank ? "between banks, " : ""}from ${input.from.name} to ${input.to.name}${tail}${by}`,
    payload: {
      organization_name: input.organizationName,
      transfer_id: input.transferId,
      from_fund: { fund_id: input.from.fundId, name: input.from.name },
      to_fund: { fund_id: input.to.fundId, name: input.to.name },
      amount,
      reason,
      approved_by: [...input.approvedBy],
      reference: input.reference ?? null,
      ...(bank ? { kind: "bank_move" } : {}),
      ...(input.seenAtBank ? { seen_at_bank: input.seenAtBank } : {}),
    },
  };
}

/**
 *   "A $40,000.00 special assessment for the roof, $400.00 per unit, due Jan 15, 2027."
 * Owners see it (the catalogue's default). It carries the totals and the
 * schedule only: never a household, a unit number or a member.
 */
export function buildSpecialAssessmentPublishedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly fund: FundSubject;
  readonly purpose: string;
  readonly totalCents: number;
  readonly unitCount: number;
  /** Smallest and largest per-unit share, in cents (equal under an equal split). */
  readonly perUnitMinCents: number;
  readonly perUnitMaxCents: number;
  readonly installments: ReadonlyArray<{ readonly dueDate: string; readonly share: number }>;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const purpose = input.purpose.trim().replace(/[.!?]+$/, "");
  const total = input.totalCents / 100;
  const min = input.perUnitMinCents / 100;
  const max = input.perUnitMaxCents / 100;
  const perUnit = min === max ? `${formatMoney(min)} per unit` : `${formatMoney(min)} to ${formatMoney(max)} per unit`;
  const first = input.installments[0]?.dueDate ?? "";
  const when =
    input.installments.length > 1
      ? `in ${input.installments.length} installments, the first due ${formatDay(first)}`
      : `due ${formatDay(first)}`;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "special_assessment_published",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("special_assessment_published"),
    summary: `A ${formatMoney(total)} special assessment for ${purpose}, ${perUnit}, ${when}.`,
    payload: {
      organization_name: input.organizationName,
      fund_id: input.fund.fundId,
      fund_name: input.fund.name,
      purpose,
      total,
      unit_count: input.unitCount,
      per_unit_min: min,
      per_unit_max: max,
      installments: input.installments.map((i) => ({ due_date: i.dueDate, share: i.share })),
    },
  };
}

/** The report a ledger entry describes. Never carries a household. */
export interface FinancialReportSubject {
  readonly reportId: string;
  readonly title: string;
  readonly reportType: string;
  readonly periodStart: string | null;
  readonly periodEnd: string;
  /** Owners see the entry only when the report is for owners. */
  readonly audience: "owners" | "board";
}

function reportPayload(report: FinancialReportSubject, organizationName: string | null) {
  return {
    organization_name: organizationName,
    report_id: report.reportId,
    title: report.title,
    report_type: report.reportType,
    period_start: report.periodStart,
    period_end: report.periodEnd,
    audience: report.audience,
  };
}

const reportVisibility = (report: FinancialReportSubject, eventType: string): LedgerVisibility =>
  report.audience === "owners" ? "owners" : defaultVisibilityFor(eventType);

/**
 *   "The board published the 2026 budget (Jan–Dec 2026)."
 * Owners see it when the report's audience is owners, else the board only.
 */
export function buildFinancialReportPublishedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly report: FinancialReportSubject;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const r = input.report;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "financial_report_published",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: reportVisibility(r, "financial_report_published"),
    summary: `The board published the ${r.title} (${reportPeriodLabel(r.periodStart, r.periodEnd)}).`,
    payload: reportPayload(r, input.organizationName),
  };
}

/**
 *   "The June 2026 income statement was withdrawn: posted to the wrong year."
 * Visible as the published entry was.
 */
export function buildFinancialReportWithdrawnEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly report: FinancialReportSubject;
  readonly reason: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const r = input.report;
  const reason = input.reason.trim();
  const tail = reason ? `: ${reason}${/[.!?]$/.test(reason) ? "" : "."}` : ".";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "financial_report_withdrawn",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: reportVisibility(r, "financial_report_withdrawn"),
    summary: `The ${r.title} was withdrawn${tail}`,
    payload: { ...reportPayload(r, input.organizationName), reason },
  };
}

/**
 *   "Finances set to Collect (was Track)."
 * Board-only. The payload lists the funds left holding a balance.
 */
export function buildFinanceLevelChangedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly from: FinanceLevel;
  readonly to: FinanceLevel;
  readonly fundsWithBalance: ReadonlyArray<{ readonly name: string; readonly cents: number }>;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "finance_level_changed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("finance_level_changed"),
    summary: `Finances set to ${levelLabel(input.to)} (was ${levelLabel(input.from)}).`,
    payload: {
      organization_name: input.organizationName,
      from: input.from,
      to: input.to,
      funds_with_balance: input.fundsWithBalance.map((f) => ({ name: f.name, amount: f.cents / 100 })),
    },
  };
}

// ── Bank accounts (docs/spec-bank-accounts.md §2, Community Ledger) ─────────

/** "Operating checking ••1234": a bank account as an entry names it. */
export const bankAccountPhrase = (a: { readonly name?: string | null; readonly mask?: string | null }): string =>
  `${a.name?.trim() || "Account"}${a.mask ? ` ••${a.mask}` : ""}`;

function bankBase(type: "bank_connected" | "bank_disconnected" | "bank_account_mapped" | "deposit_matched" | "payout_matched", organizationId: string, actor: LedgerActor, occurredAt: string) {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: organizationId,
    event_type: type,
    occurred_at: occurredAt,
    actor_user: actor.userId,
    actor_name: actor.name,
    actor_email: actor.email,
    visibility: defaultVisibilityFor(type),
  } as const;
}

/** "First Platypus Bank connected: Operating checking ••1234, Reserve savings ••5678." */
export function buildBankConnectedEntry(input: {
  readonly organizationId: string;
  readonly institution: string;
  readonly accounts: ReadonlyArray<{ readonly name?: string | null; readonly mask?: string | null }>;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const names = input.accounts.map(bankAccountPhrase);
  return {
    ...bankBase("bank_connected", input.organizationId, input.actor, input.occurredAt),
    summary: `${input.institution} connected${names.length ? `: ${names.join(", ")}` : ""}.`,
    payload: { institution: input.institution, accounts: input.accounts.map((a) => ({ name: a.name ?? null, mask: a.mask ?? null })) },
  };
}

/** "First Platypus Bank disconnected; its history stays." */
export function buildBankDisconnectedEntry(input: {
  readonly organizationId: string;
  readonly institution: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    ...bankBase("bank_disconnected", input.organizationId, input.actor, input.occurredAt),
    summary: `${input.institution} disconnected; its history stays.`,
    payload: { institution: input.institution },
  };
}

/** "Reserve savings ••5678 now holds the Reserve fund." */
export function buildBankAccountMappedEntry(input: {
  readonly organizationId: string;
  readonly account: { readonly id?: string; readonly name?: string | null; readonly mask?: string | null };
  readonly fundName: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    ...bankBase("bank_account_mapped", input.organizationId, input.actor, input.occurredAt),
    summary: `${bankAccountPhrase(input.account)} now holds the ${input.fundName} fund.`,
    payload: { account: input.account.id ?? null, accountName: input.account.name ?? null, mask: input.account.mask ?? null, fund: input.fundName },
  };
}

/**
 *   "Deposit closed Dec 4, 2026 ($4,310.00) found on Operating checking ••1234 on Dec 6, 2026."
 * Board-only (the catalogue's default). Never names a household: the deposit
 * is told by its day and the bank's amount.
 */
export function buildDepositMatchedEntry(input: {
  readonly organizationId: string;
  readonly depositId: string;
  readonly depositDate: string | null;
  readonly transactionId: string;
  /** The feed row's amount, in dollars. */
  readonly amount: unknown;
  readonly bankDate: string;
  readonly account: { readonly id?: string | null; readonly name?: string | null; readonly mask?: string | null };
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const amount = toLedgerAmount(input.amount);
  const closed = input.depositDate ? ` closed ${formatDay(input.depositDate)}` : "";
  return {
    ...bankBase("deposit_matched", input.organizationId, input.actor, input.occurredAt),
    summary: `Deposit${closed} (${formatMoney(amount)}) found on ${bankAccountPhrase(input.account)} on ${formatDay(input.bankDate)}.`,
    payload: {
      deposit_id: input.depositId,
      deposit_date: input.depositDate,
      transaction_id: input.transactionId,
      amount,
      bank_date: input.bankDate,
      account: { id: input.account.id ?? null, name: input.account.name ?? null, mask: input.account.mask ?? null },
    },
  };
}

/** "Payout to Operating checking ••1234 ($1,284.50) found at the bank on Dec 15." */
export function buildPayoutMatchedEntry(input: {
  readonly organizationId: string;
  readonly payoutId: string;
  readonly stripePayoutId: string | null;
  readonly transactionId: string;
  /** Dollars. */
  readonly amount: unknown;
  readonly bankDate: string;
  readonly account: { readonly id?: string | null; readonly name?: string | null; readonly mask?: string | null };
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const amount = toLedgerAmount(input.amount);
  return {
    ...bankBase("payout_matched", input.organizationId, input.actor, input.occurredAt),
    summary: `Payout to ${bankAccountPhrase(input.account)} (${formatMoney(amount)}) found at the bank on ${formatDay(input.bankDate)}.`,
    payload: {
      payout_id: input.payoutId,
      stripe_payout_id: input.stripePayoutId,
      transaction_id: input.transactionId,
      amount,
      bank_date: input.bankDate,
      account: { id: input.account.id ?? null, name: input.account.name ?? null, mask: input.account.mask ?? null },
    },
  };
}

// ── QuickBooks Online (docs/spec-quickbooks.md §2, Community Ledger) ────────
// No entry per mirrored row: only the link's life (connect, the first copy,
// disconnect, a change of company). Matching and fund mapping write none (§2).

type QuickbooksEvent =
  | "quickbooks_connected"
  | "quickbooks_backfill_done"
  | "quickbooks_disconnected"
  | "quickbooks_company_changed"
  | "quickbooks_writing_started"
  | "quickbooks_owner_changed"
  | "quickbooks_hold_settled";

function quickbooksBase(type: QuickbooksEvent, organizationId: string, actor: LedgerActor, occurredAt: string) {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: organizationId,
    event_type: type,
    occurred_at: occurredAt,
    actor_user: actor.userId,
    actor_name: actor.name,
    actor_email: actor.email,
    visibility: defaultVisibilityFor(type),
  } as const;
}

/** "Harbor Books (QuickBooks) connected by Pat Park. QuickBooks now leads invoices and payments." */
export function buildQuickbooksConnectedEntry(input: {
  readonly organizationId: string;
  readonly company: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    ...quickbooksBase("quickbooks_connected", input.organizationId, input.actor, input.occurredAt),
    summary: `${input.company} (QuickBooks) connected by ${input.actor.name}. QuickBooks now leads invoices and payments.`,
    payload: { company: input.company },
  };
}

/** "QuickBooks disconnected by Pat Park. Copied rows are kept, read-only." */
export function buildQuickbooksDisconnectedEntry(input: {
  readonly organizationId: string;
  readonly company: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    ...quickbooksBase("quickbooks_disconnected", input.organizationId, input.actor, input.occurredAt),
    summary: `QuickBooks disconnected by ${input.actor.name}. Copied rows are kept, read-only.`,
    payload: { company: input.company },
  };
}

/** "QuickBooks company changed from Harbor Books to Harbor HOA; nothing before Dec 4, 2026 is imported from the new one." */
export function buildQuickbooksCompanyChangedEntry(input: {
  readonly organizationId: string;
  readonly from: string;
  readonly to: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const cutover = input.occurredAt.slice(0, 10);
  return {
    ...quickbooksBase("quickbooks_company_changed", input.organizationId, input.actor, input.occurredAt),
    summary: `QuickBooks company changed from ${input.from} to ${input.to}; nothing before ${formatDay(cutover)} is imported from the new one.`,
    payload: { from: input.from, to: input.to, cutover_date: cutover },
  };
}

/** "Copied 1,240 invoices and 1,198 payments from QuickBooks; 3 customers wait on matching." */
export function buildQuickbooksBackfillDoneEntry(input: {
  readonly organizationId: string;
  readonly invoices: number;
  readonly payments: number;
  /** Customers neither confirmed nor ignored. */
  readonly waiting: number;
  readonly company: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const n = (x: number) => x.toLocaleString("en-US");
  const s = (x: number) => (x === 1 ? "" : "s");
  const { invoices, payments, waiting } = input;
  return {
    ...quickbooksBase("quickbooks_backfill_done", input.organizationId, input.actor, input.occurredAt),
    summary: `Copied ${n(invoices)} invoice${s(invoices)} and ${n(payments)} payment${s(payments)} from QuickBooks; ${n(waiting)} customer${s(waiting)} wait${waiting === 1 ? "s" : ""} on matching.`,
    payload: { invoices, payments, waiting, company: input.company },
  };
}

/** "Writing to QuickBooks started by Pat Park, from Dec 1, 2026." */
export function buildQuickbooksWritingStartedEntry(input: {
  readonly organizationId: string;
  readonly from: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    ...quickbooksBase("quickbooks_writing_started", input.organizationId, input.actor, input.occurredAt),
    summary: `Writing to QuickBooks started by ${input.actor.name}, from ${formatDay(input.from)}.`,
    payload: { from: input.from },
  };
}

/** "QuickBooks payments are now recorded by the bookkeeper, by Pat Park." One entry per thing that changed. */
export function buildQuickbooksOwnerChangedEntry(input: {
  readonly organizationId: string;
  readonly what: "bills" | "payments";
  readonly to: "app" | "quickbooks";
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const who = input.what === "bills"
    ? input.to === "app" ? "Bills are now sent by HOA Connect" : "Bills are now sent from QuickBooks"
    : input.to === "app" ? "QuickBooks payments are now recorded in HOA Connect" : "QuickBooks payments are now recorded by the bookkeeper";
  return {
    ...quickbooksBase("quickbooks_owner_changed", input.organizationId, input.actor, input.occurredAt),
    summary: `${who}, by ${input.actor.name}.`,
    payload: { what: input.what, to: input.to },
  };
}

/** "A possible duplicate payment in QuickBooks was settled by Pat Park." Never names a household. */
export function buildQuickbooksHoldSettledEntry(input: {
  readonly organizationId: string;
  readonly reason: string;
  readonly decision: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const what = input.reason === "possible_duplicate" ? "A possible duplicate payment in QuickBooks" : "A QuickBooks item";
  return {
    ...quickbooksBase("quickbooks_hold_settled", input.organizationId, input.actor, input.occurredAt),
    summary: `${what} was settled by ${input.actor.name}.`,
    payload: { reason: input.reason, decision: input.decision },
  };
}

/**
 *   "Law followed set to Florida · Condominium (Chapter 718) by Pat Lee (was Not set)."
 */
export function buildGoverningLawChangedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly from: string;
  readonly to: string;
  readonly values: Readonly<Record<string, unknown>>;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "governing_law_changed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("governing_law_changed"),
    summary: `Law followed set to ${input.to} by ${input.actor.name} (was ${input.from}).`,
    payload: { organization_name: input.organizationName, from: input.from, to: input.to, values: input.values },
  };
}

/**
 *   "Late fees changed by Pat Lee: late fee $25.00 → $50.00, grace period 15 → 10 days."
 */
export function buildCollectionRulesChangedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  /** One short phrase per changed rule ("grace period 15 → 10 days"). */
  readonly changes: readonly string[];
  readonly values: Readonly<Record<string, unknown>>;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
  /** "Collection rules" once interest or the apply order changed (4.9a); "Late fees" otherwise. */
  readonly heading?: string;
}): LedgerEntry {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "collection_rules_changed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("collection_rules_changed"),
    summary: `${input.heading ?? "Late fees"} changed by ${input.actor.name}: ${input.changes.join(", ")}.`,
    payload: { organization_name: input.organizationName, values: input.values },
  };
}

/**
 *   "Reserve savings now goes to Reserve savings ••6789 (Truist), changed by Pat Lee."
 *   "Bank account ••6789 (Truist) added for payouts by Pat Lee."
 * (docs/spec-fund-routing.md §5: each change to the accounts or the map is audited.)
 */
export function buildPayoutAccountsChangedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  /** One sentence, without the actor ("Bank account ••6789 added for payouts"). */
  readonly change: string;
  readonly action: "added" | "removed" | "default" | "mapped" | "linked";
  readonly values: Readonly<Record<string, unknown>>;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "payout_accounts_changed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("payout_accounts_changed"),
    summary: `${input.change}, by ${input.actor.name}.`,
    payload: { organization_name: input.organizationName, action: input.action, ...input.values },
  };
}

/**
 *   "Late fee of $25.00 on Monthly dues — December 2026 for Jane Smith skipped by Pat Lee."
 *   "Interest for December 2026 on Monthly dues — December 2026 for Jane Smith skipped by Pat Lee."
 * (docs/spec-payments-desk.md §19.8.)
 */
export function buildFeeSkippedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly chargeId: string;
  readonly chargeTitle: string;
  readonly kind: "late_fee" | "interest";
  /** `once`, or `YYYY-MM`. */
  readonly period: string;
  /** The amount the list showed, when known. */
  readonly amount?: number | null;
  readonly memberName: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const month = /^\d{4}-\d{2}$/.test(input.period)
    ? new Date(`${input.period}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    : null;
  const amount = input.amount != null && input.amount > 0 ? ` of ${formatMoney(input.amount, "USD")}` : "";
  const what = input.kind === "late_fee" ? `Late fee${amount}${month ? ` for ${month}` : ""}` : `Interest${amount}${month ? ` for ${month}` : ""}`;
  const who = input.memberName ? ` for ${input.memberName}` : "";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "fee_skipped",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("fee_skipped"),
    summary: `${what} on ${input.chargeTitle}${who} skipped by ${input.actor.name}.`,
    payload: { organization_name: input.organizationName, charge_id: input.chargeId, kind: input.kind, period: input.period, amount: input.amount ?? null },
  };
}

/**
 *   "Books opened on Jan 1, 2027 at $152,400.00; $12,400.00 under review."
 * Board-only: it names bank accounts and the association's cash (4.11).
 */
export function buildBooksOpenedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly summary: string;
  readonly startDate: string;
  readonly statementTotal: number;
  readonly underReview: number;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "books_opened",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("books_opened"),
    summary: input.summary,
    payload: { organization_name: input.organizationName, start_date: input.startDate, statement_total: input.statementTotal, under_review: input.underReview },
  };
}

/**
 *   "Move $8,000.00 from the opening under review to Reserve savings (2025, confirmed by the accountant): posted."
 * Board-only (4.11): an owner adjustment names a household.
 */
export function buildOpeningAdjustedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly adjustmentId: string;
  readonly kind: string;
  readonly summary: string;
  readonly amount: number;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "opening_adjusted",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("opening_adjusted"),
    summary: input.summary,
    payload: { organization_name: input.organizationName, adjustment_id: input.adjustmentId, kind: input.kind, amount: input.amount },
  };
}

// ── Past Years (docs/spec-past-books.md §9, package PB.7) ───────────────────

/** "2026 in Past Years closed by Pat Lee." Board-only: the worksheet is the board's until shared. */
export function buildPastYearClosedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly year: number;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "past_year_closed",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("past_year_closed"),
    summary: `${input.year} in Past Years closed by ${input.actor.name}.`,
    payload: { organization_name: input.organizationName, year: input.year },
  };
}

/** "2026 in Past Years reopened by Pat Lee: a March deposit was labelled to the wrong home." */
export function buildPastYearReopenedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly year: number;
  readonly reason: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "past_year_reopened",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("past_year_reopened"),
    summary: `${input.year} in Past Years reopened by ${input.actor.name}: ${input.reason}`,
    payload: { organization_name: input.organizationName, year: input.year, reason: input.reason },
  };
}

/** "Pat Lee labelled a $20.00 row dated Feb 20, 2027 after February was shared with owners: Insurance." Board-only. */
export function buildPastRowLabelledEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly year: number;
  readonly rowId: string;
  readonly date: string;
  readonly amountCents: number;
  /** "March": the shared month the row is in. */
  readonly sharedMonth: string;
  /** What the row became, in words with no payer or bank wording. */
  readonly became: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const eventType = "past_row_labelled_after_sharing";
  const day = new Date(`${input.date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const amount = `${input.amountCents < 0 ? "−" : ""}$${(Math.abs(input.amountCents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: eventType,
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor(eventType),
    summary: `${input.actor.name} labelled a ${amount} row dated ${day} after ${input.sharedMonth} was shared with owners: ${input.became}.`,
    payload: { organization_name: input.organizationName, year: input.year, row: input.rowId, date: input.date, amount: input.amountCents / 100, became: input.became },
  };
}

/**
 * "2026 in Past Years shared with owners by Pat Lee." / "… taken back from
 * owners by Pat Lee." Board-only. With `change`, by month
 * (docs/spec-finance-year-parts.md §4.4): "January to February 2027 in Past
 * Years shared with owners …", "March 2027 … added for owners …".
 */
export function buildPastYearSharedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly year: number;
  readonly shared: boolean;
  /** The months this write shared, added or took back, in words, and the last month owners see now and saw before. */
  readonly change?: { readonly months: string | null; readonly added: boolean; readonly through: string | null; readonly was: string | null };
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const eventType = input.shared ? "past_year_shared" : "past_year_unshared";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: eventType,
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor(eventType),
    summary: `${input.change?.months ?? input.year} in Past Years ${input.shared ? (input.change?.added ? "added for owners" : "shared with owners") : "taken back from owners"} by ${input.actor.name}.`,
    payload: { organization_name: input.organizationName, year: input.year, ...(input.change ? { through: input.change.through, was: input.change.was } : {}) },
  };
}

/**
 * "Pat Lee set Cy Home's start date on Unit 2 to Jan 1, 2025 (was not set)."
 * "Pat Lee confirmed Cy Home owned Unit 2 before 2025: start date set to Jan 1, 2025."
 */
export function buildOwnerStartSetEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly unitId: string;
  readonly unitLabel: string;
  readonly linkId: string;
  readonly ownerName: string;
  readonly startDate: string;
  readonly previousDate: string | null;
  readonly beforeYear: number | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const summary = input.beforeYear
    ? `${input.actor.name} confirmed ${input.ownerName} owned ${input.unitLabel} before ${input.beforeYear}: start date set to ${day(input.startDate)}.`
    : `${input.actor.name} set ${input.ownerName}'s start date on ${input.unitLabel} to ${day(input.startDate)} (was ${input.previousDate ? day(input.previousDate) : "not set"}).`;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "owner_start_set",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("owner_start_set"),
    summary,
    payload: {
      organization_name: input.organizationName,
      unit_id: input.unitId,
      link_id: input.linkId,
      start_date: input.startDate,
      previous_start_date: input.previousDate,
      confirmed_before_year: input.beforeYear,
    },
  };
}

// ── Past books helpers (docs/spec-past-books.md §15 PB.11) ──────────────────

const helperDay = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "no end date";

/**
 *   "Pat Lee gave Sam Ray past books helper access (Read and note) until Feb 11, 2027."
 *   "Pat Lee renewed Sam Ray's past books helper access until Apr 12, 2027."
 *   "Pat Lee took back Sam Ray's past books helper access."
 * Board-only.
 */
export function buildPastHelperEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly change: "granted" | "renewed" | "revoked";
  readonly grantId: string;
  readonly memberId: string | null;
  readonly helperName: string;
  readonly levelText: string;
  readonly expiresAt: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const eventType = `past_helper_${input.change}` as const;
  const summary =
    input.change === "granted"
      ? `${input.actor.name} gave ${input.helperName} past books helper access (${input.levelText}) until ${helperDay(input.expiresAt)}.`
      : input.change === "renewed"
        ? `${input.actor.name} renewed ${input.helperName}'s past books helper access until ${helperDay(input.expiresAt)}.`
        : `${input.actor.name} took back ${input.helperName}'s past books helper access.`;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: eventType,
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor(eventType),
    summary,
    payload: {
      organization_name: input.organizationName,
      grant_id: input.grantId,
      member_id: input.memberId,
      helper_name: input.helperName,
      level: input.levelText,
      expires_at: input.expiresAt,
    },
  };
}

/** "Mar 3, 2026 ZELLE FROM J SMITH (+$1,280.00)" */
const helperRowText = (r: { date: string; name: string; amount: number }) =>
  `${new Date(`${r.date.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })} ${r.name} (${r.amount < 0 ? "-" : "+"}$${Math.abs(r.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`;

/**
 *   "Sam Ray (past books helper) noted Mar 3, 2026 ZELLE FROM J SMITH (+$1,280.00)."
 *   "Sam Ray (past books helper) suggested labels for 3 past bank rows."
 *   "Sam Ray (past books helper) answered a question about past finances."
 * Under the helper's own name. Board-only.
 */
export function buildPastHelperWorkEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly work: "noted" | "suggested" | "answered";
  readonly grantId: string;
  readonly rows: ReadonlyArray<{ id: string; date: string; name: string; amount: number }>;
  readonly note?: string | null;
  /** `answered`: the question and the answer as it now stands. */
  readonly questionId?: string;
  readonly answer?: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const eventType = `past_helper_${input.work}` as const;
  const first = input.rows[0];
  const summary =
    input.work === "answered"
      ? `${input.actor.name} (past books helper) answered a question about past finances.`
      : input.work === "noted"
      ? `${input.actor.name} (past books helper) noted ${first ? helperRowText(first) : "a past bank row"}.`
      : input.rows.length === 1 && first
        ? `${input.actor.name} (past books helper) suggested labels for ${helperRowText(first)}.`
        : `${input.actor.name} (past books helper) suggested labels for ${input.rows.length} past bank rows.`;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: eventType,
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor(eventType),
    summary,
    payload: {
      organization_name: input.organizationName,
      grant_id: input.grantId,
      row_ids: input.rows.map((r) => r.id),
      ...(input.work === "noted" ? { note: input.note ?? null } : {}),
      ...(input.work === "answered" ? { question_id: input.questionId ?? null, answer: input.answer ?? null } : {}),
    },
  };
}

// ── Pay links (docs/spec-pay-link.md §2.5, §6.3, package 3.1b) ───────────────

/**
 *   "Pay links for Jane Smith turned off by Pat Lee: 2 links."
 *   "Every pay link turned off by Pat Lee: 212 links."
 */
export function buildPayLinksRevokedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  /** Null when every link of the community was turned off. */
  readonly memberId: string | null;
  readonly householdName: string | null;
  readonly count: number;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const links = `${input.count} link${input.count === 1 ? "" : "s"}`;
  const what = input.memberId ? `Pay links for ${input.householdName || "one home"} turned off` : "Every pay link turned off";
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "pay_links_revoked",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("pay_links_revoked"),
    summary: `${what} by ${input.actor.name}: ${links}.`,
    payload: { organization_name: input.organizationName, ...(input.memberId ? { member_id: input.memberId } : { all: true }), count: input.count },
  };
}

/** "Paying from a link turned off by Pat Lee." */
export function buildPayLinksSwitchedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly on: boolean;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "pay_links_switched",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("pay_links_switched"),
    summary: `Paying from a link turned ${input.on ? "on" : "off"} by ${input.actor.name}.`,
    payload: { organization_name: input.organizationName, on: input.on },
  };
}

/** "Pay link for Jane Smith copied by Pat Lee." The link itself is never recorded. */
export function buildPayLinkCopiedEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly memberId: string;
  readonly householdName: string | null;
  readonly linkId: string;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: "pay_link_copied",
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor("pay_link_copied"),
    summary: `Pay link for ${input.householdName || "one home"} copied by ${input.actor.name}.`,
    payload: { organization_name: input.organizationName, member_id: input.memberId, link_id: input.linkId },
  };
}

// ── Import of homes and owners (docs/spec-payments-onboarding.md §2) ────────

/** "Pat Lee imported 28 homes and 41 owners from payhoa-units.xlsx." / "Pat Lee undid the import of …". */
export function buildHomesImportEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly importId: string;
  readonly fileName: string;
  readonly homes: number;
  readonly owners: number;
  readonly undone: boolean;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const event = input.undone ? "homes_import_undone" : "homes_imported";
  const what = `${input.homes} home${input.homes === 1 ? "" : "s"} and ${input.owners} owner${input.owners === 1 ? "" : "s"}`;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: event,
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor(event),
    summary: input.undone
      ? `${input.actor.name} undid the import of ${input.fileName}: ${what} removed.`
      : `${input.actor.name} imported ${what} from ${input.fileName}.`,
    payload: {
      organization_name: input.organizationName,
      import_id: input.importId,
      file_name: input.fileName,
      homes: input.homes,
      owners: input.owners,
    },
  };
}

// ── Go live with payments (docs/spec-payments-onboarding.md §5.3) ───────────

const LAUNCH_MARK_WORDS: Record<"letter_sent" | "owners_invited" | "no_old_balances", string> = {
  letter_sent: "Letter sent",
  owners_invited: "Owners invited",
  no_old_balances: "No Old Balances",
};

/** "Pat Lee marked Letter sent (2026-12-20): Mailed 34 letters." / "Pat Lee took back Letter sent." */
export function buildPaymentsLaunchMarkEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly step: "letter_sent" | "owners_invited" | "no_old_balances";
  readonly done: boolean;
  readonly at: string | null;
  readonly note: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const event = input.done ? "launch_step_marked" : "launch_step_unmarked";
  const words = LAUNCH_MARK_WORDS[input.step];
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: event,
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor(event),
    summary: input.done
      ? `${input.actor.name} marked "${words}" (${input.at})${input.note ? `: ${input.note}` : ""}.`
      : `${input.actor.name} took back "${words}".`,
    payload: { organization_name: input.organizationName, step: input.step, at: input.at, note: input.note },
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * board_approval_passed · board_approval_failed · board_approval_tabled
 * ────────────────────────────────────────────────────────────────────────── */

type LinkedRecord = { readonly id: string; readonly title: string } | null;

/**
 * The board's answer on a motion (docs/spec-decision-track.md, slice 1).
 * A vote by the board is named (slice 2, decided 2026-12-19): `rollCall` carries
 * each director's vote by name and the seats that did not vote, and the sentence
 * joins the summary. A sign-off carries none.
 */
export function buildBoardApprovalEntry(input: {
  readonly organizationId: string;
  readonly organizationName: string | null;
  readonly approval: {
    readonly approvalId: string;
    readonly motion: string;
    readonly method: string;
    readonly yes: number;
    readonly no: number;
    readonly abstain: number;
    readonly optionLabel: string | null;
    readonly optionCost: number | null;
    readonly decision: LinkedRecord;
    readonly meeting: LinkedRecord;
    readonly idea: LinkedRecord;
  };
  readonly status: "passed" | "failed" | "tabled";
  readonly note: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
  readonly rollCall?: {
    readonly sentence: string;
    readonly yes: readonly string[];
    readonly no: readonly string[];
    readonly abstain: readonly string[];
    readonly notVoting: readonly string[];
  } | null;
}): LedgerEntry {
  const a = input.approval;
  const eventType = `board_approval_${input.status}` as const;
  const words = { passed: "The board approved", failed: "The board did not approve", tabled: "The board tabled" }[input.status];
  const note = input.note?.trim() || null;
  let summary = `${words}: ${a.motion.replace(/[.\s]+$/, "")}.`;
  if (note) summary += ` ${note}${/[.!?…]$/.test(note) ? "" : "."}`;
  const roll = input.rollCall ?? null;
  if (roll) summary += ` ${roll.sentence}`;
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: input.organizationId,
    event_type: eventType,
    occurred_at: input.occurredAt,
    actor_user: input.actor.userId,
    actor_name: input.actor.name,
    actor_email: input.actor.email,
    visibility: defaultVisibilityFor(eventType),
    summary,
    payload: {
      organization_name: input.organizationName,
      approval_id: a.approvalId,
      motion: a.motion,
      method: a.method,
      status: input.status,
      yes: a.yes,
      no: a.no,
      abstain: a.abstain,
      note,
      option_label: a.optionLabel,
      option_cost: a.optionCost,
      decision_id: a.decision?.id ?? null,
      decision_title: a.decision?.title ?? null,
      meeting_id: a.meeting?.id ?? null,
      meeting_title: a.meeting?.title ?? null,
      idea_id: a.idea?.id ?? null,
      idea_title: a.idea?.title ?? null,
      ...(roll ? { roll_call: { yes: [...roll.yes], no: [...roll.no], abstain: [...roll.abstain], not_voting: [...roll.notVoting] } } : {}),
    },
  };
}

// ── Payment options (docs/spec-payment-options.md §2.7) ─────────────────────
// Board-only; none names a household.

function paymentOptionsBase(
  type: "payment_setup_changed" | "payment_methods_changed" | "pay_to_changed",
  organizationId: string,
  actor: LedgerActor,
  occurredAt: string,
) {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: organizationId,
    event_type: type,
    occurred_at: occurredAt,
    actor_user: actor.userId,
    actor_name: actor.name,
    actor_email: actor.email,
    visibility: defaultVisibilityFor(type),
  } as const;
}

/** "Payment setup changed from HOA Connect only to QuickBooks with HOA Connect billing, starting Apr 1, 2027, by Pat Lee." */
export function buildPaymentSetupChangedEntry(input: {
  readonly organizationId: string;
  /** Setup names in words; `from` null for the first choice. */
  readonly from: string | null;
  readonly to: string;
  readonly start: string | null;
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const change = input.from ? `changed from ${input.from} to ${input.to}` : `set to ${input.to}`;
  const starting = input.start ? `, starting ${formatDay(input.start)},` : "";
  return {
    ...paymentOptionsBase("payment_setup_changed", input.organizationId, input.actor, input.occurredAt),
    summary: `Payment setup ${change}${starting} by ${input.actor.name}.`,
    payload: { from: input.from, to: input.to, start: input.start },
  };
}

/** "Ways to pay changed by Pat Lee: Zelle on, checks off." */
export function buildPaymentMethodsChangedEntry(input: {
  readonly organizationId: string;
  readonly changes: readonly string[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  return {
    ...paymentOptionsBase("payment_methods_changed", input.organizationId, input.actor, input.occurredAt),
    summary: `Ways to pay changed by ${input.actor.name}: ${input.changes.join(", ")}.`,
    payload: { changes: [...input.changes] },
  };
}

/** "Where members send money changed by Pat Lee: Operating account, Zelle address and check address." */
export function buildPayToChangedEntry(input: {
  readonly organizationId: string;
  readonly account: string;
  /** Field names in words ("Zelle address"). Never the values. */
  readonly fields: readonly string[];
  readonly actor: LedgerActor;
  readonly occurredAt: string;
}): LedgerEntry {
  const f = input.fields;
  const list = f.length > 1 ? `${f.slice(0, -1).join(", ")} and ${f[f.length - 1]}` : (f[0] ?? "details");
  return {
    ...paymentOptionsBase("pay_to_changed", input.organizationId, input.actor, input.occurredAt),
    summary: `Where members send money changed by ${input.actor.name}: ${input.account}, ${list}.`,
    payload: { account: input.account, fields: [...f] },
  };
}
