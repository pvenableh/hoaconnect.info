/**
 * Closing a decision (docs/spec-decisions.md, "Closing and the outcome"): the
 * ONE close path. `POST /api/org/polls/close` and the auto-close at the start
 * of every reminder tick both run `closeDecision`, so a ballot closed by hand
 * and one closed at its deadline are tallied, decided and recorded the same way.
 *
 *   1. One batched read: the decision, its options, every vote row, the frozen
 *      eligibility list and the community's name.
 *   2. Only an OPEN decision closes. Anything else is a no-op: no write, no row.
 *   3. The tally and outcome (`decisionResult`: by weight from the frozen list
 *      on a ballot, one vote one weight on a poll). Only counts leave here.
 *   4. `status` closed, `closed_at`, and `closes_at` restamped when it would not
 *      anchor the reminder engine's "closed" stage (none, still ahead, or too
 *      old for its 48 h window), so the community hears the result.
 *   5. The ledger row: `ballot_closed` for a ballot, `poll_closed` for a poll.
 *      A failed ledger write does not undo the close; it is reported.
 *   6. The "closed" notification, through the engine (`notifyReminderEvent`):
 *      the same key the tick would claim, so the result goes out once.
 *
 * Two closers racing on one decision (a hand close in the same second as the
 * tick) could both see it open; the window is one read wide and the tick runs
 * hourly, so this does not lock.
 */
import { readItems, updateItem } from "@directus/sdk";
import type { BatchSpec } from "./directus-graphql";
import { DECISION_FIELDS, ELIGIBLE_FIELDS, OPTION_FIELDS } from "./decision-reads";
import { buildBallotClosedEntry, buildPollClosedEntry, type PollTally } from "#core/shared/ledger/entries";
import type { LedgerActor, LedgerEntry } from "#core/shared/ledger/entry";
import { decisionResult, type DecisionResult } from "#core/shared/decisions/view";
import { parseDecimal } from "#core/shared/decisions/weighting";
import type { DecisionRow } from "#core/shared/decisions/records";
import { instant } from "#core/shared/reminders/rules";

/** Past this (40 h; the engine's window is 48) a scheduled close time is too old to announce from. */
export const CLOSED_STAMP_AFTER_MS = 40 * 3_600_000;

/** Who closes a decision at its deadline: the system, as the billing worker is. */
export const DEADLINE_ACTOR: LedgerActor = { userId: null, name: "Decision deadline", email: null };

type CloseKey = "dec_poll" | "dec_options" | "dec_votes" | "dec_eligible" | "dec_org";

/** The reads closing needs, as one batch. A foreign id misses. */
export function closeSpecs(orgId: string, pollId: string): Record<CloseKey, BatchSpec> {
  const org = { _eq: orgId };
  const ofPoll = { poll: { _eq: pollId }, organization: org };
  return {
    dec_poll: { collection: "hoa_polls", filter: { id: { _eq: pollId }, organization: org }, fields: [...DECISION_FIELDS], limit: 1 },
    dec_options: { collection: "hoa_poll_options", filter: ofPoll, fields: [...OPTION_FIELDS], sort: ["sort"], limit: -1 },
    // No names: closing counts.
    dec_votes: { collection: "hoa_poll_votes", filter: ofPoll, fields: ["id", "poll", "option_id", "user", "unit", "cast_by"], limit: -1 },
    dec_eligible: { collection: "hoa_poll_eligible_units", filter: ofPoll, fields: [...ELIGIBLE_FIELDS], limit: -1 },
    dec_org: { collection: "hoa_organizations", filter: { id: org }, fields: ["name"], limit: 1 },
  };
}

export interface DecisionForClose {
  readonly decision: DecisionRow;
  readonly organizationName: string | null;
  readonly result: DecisionResult;
}

/** One decision of THIS community with its result as it stands, in one request; null when it misses. */
export async function readDecisionForClose(orgId: string, pollId: string): Promise<DecisionForClose | null> {
  const read = await readItemsBatch(closeSpecs(orgId, pollId));
  const decision = read.dec_poll?.[0] as DecisionRow | undefined;
  if (!decision) return null;
  const result = decisionResult({
    decision,
    options: read.dec_options ?? [],
    votes: read.dec_votes ?? [],
    eligible: read.dec_eligible ?? [],
  });
  return { decision, organizationName: read.dec_org?.[0]?.name ?? null, result };
}

/** A poll's result in the shape `poll_closed` and `poll_reopened` carry. */
export function pollTallyOf(result: DecisionResult): PollTally {
  return {
    results: result.tally.options.map((o) => ({ optionId: o.key, label: o.label, count: o.votes })),
    votesCast: result.tally.weightVoted,
    voters: result.tally.voted,
  };
}

/** The ledger row for closing this decision now, or null when it is not open. */
export function closedEntryFor(input: {
  readonly orgId: string;
  readonly loaded: DecisionForClose;
  readonly actor: LedgerActor;
  readonly closedBy: "deadline" | "hand";
  readonly occurredAt: string;
}): LedgerEntry | null {
  const { decision, organizationName, result } = input.loaded;
  if (result.kind === "ballot") {
    const o = result.outcome;
    return buildBallotClosedEntry({
      organizationId: input.orgId,
      organizationName,
      ballot: {
        pollId: decision.id,
        title: decision.title ?? "",
        closesAt: decision.closes_at ?? null,
        weighting: result.weighting ?? "unit",
        eligibleUnits: result.eligibleUnits ?? 0,
        eligibleWeight: result.eligibleWeight ?? 0,
        quorumPercent: parseDecimal(decision.quorum_percent),
        thresholdPercent: parseDecimal(decision.threshold_percent),
        thresholdBase: decision.threshold_base === "eligible" ? "eligible" : "votes_cast",
      },
      previousStatus: decision.status,
      results: result.tally.options.map((t) => ({ label: t.label, units: t.votes, weight: t.weight })),
      unitsVoted: result.tally.voted,
      weightVoted: result.tally.weightVoted,
      outcome: {
        outcome: o.outcome,
        sentence: o.sentence,
        quorumMet: o.quorumMet,
        chosen: o.chosen?.label ?? null,
        leaders: o.leaders.map((l) => l.label),
      },
      closedBy: input.closedBy,
      actor: input.actor,
      occurredAt: input.occurredAt,
    });
  }
  return buildPollClosedEntry({
    organizationId: input.orgId,
    organizationName,
    poll: {
      pollId: decision.id,
      title: decision.title ?? "",
      allowMultiple: decision.allow_multiple === true,
      closesAt: decision.closes_at ?? null,
    },
    previousStatus: decision.status,
    tally: pollTallyOf(result),
    actor: input.actor,
    occurredAt: input.occurredAt,
  });
}

/**
 * The patch that closes it: `closes_at` becomes the close moment when it would
 * not anchor the engine's "closed" stage.
 */
export function closePatch(closesAt: string | null | undefined, now: Date): Record<string, unknown> {
  const at = now.getTime();
  const scheduled = instant(closesAt ?? null);
  const stamp = !Number.isFinite(scheduled) || scheduled > at || scheduled < at - CLOSED_STAMP_AFTER_MS;
  const iso = now.toISOString();
  return { status: "closed", closed_at: iso, ...(stamp ? { closes_at: iso } : {}) };
}

export interface CloseResult {
  /** The decision exists in this community. */
  readonly found: boolean;
  /** This call closed it (false: it was not open). */
  readonly closed: boolean;
  readonly kind: "poll" | "ballot" | null;
  readonly recorded: boolean;
  readonly recordError: string | null;
  readonly summary: string | null;
  /** The outcome sentence, once closed. */
  readonly outcome: string | null;
}

/**
 * Close one decision of `orgId`: tally, decide, write, record, announce. A
 * decision that is not open is left alone.
 */
export async function closeDecision(
  orgId: string,
  pollId: string,
  actor: LedgerActor,
  opts: { now?: Date; closedBy?: "deadline" | "hand"; announce?: boolean } = {}
): Promise<CloseResult> {
  const now = opts.now ?? new Date();
  const loaded = await readDecisionForClose(orgId, pollId);
  const none = { closed: false, recorded: false, recordError: null, summary: null, outcome: null };
  if (!loaded) return { found: false, kind: null, ...none };
  const kind = loaded.result.kind;
  if (loaded.decision.status !== "open") return { found: true, kind, ...none };

  const entry = closedEntryFor({ orgId, loaded, actor, closedBy: opts.closedBy ?? "hand", occurredAt: now.toISOString() });

  await getTypedDirectus().request(updateItem("hoa_polls", pollId, closePatch(loaded.decision.closes_at, now) as any));

  let recorded = false;
  let recordError: string | null = null;
  if (entry) {
    try {
      await writeAuditEntry(entry);
      recorded = true;
    } catch (e: any) {
      console.error("[decisions/close] audit write failed:", e);
      recordError = e?.message || "The decision was closed but could not be recorded in the ledger.";
    }
  }

  if (opts.announce !== false) {
    await notifyReminderEvent(orgId, { collection: "hoa_polls", id: pollId }, "closed");
  }

  return {
    found: true,
    closed: true,
    kind,
    recorded,
    recordError,
    summary: entry?.summary ?? null,
    outcome: loaded.result.outcome.sentence,
  };
}

/** At most this many decisions close in one tick; the rest close on the next. */
export const AUTO_CLOSE_LIMIT = 25;

export interface AutoCloseResult {
  /** Open decisions past `closes_at`, oldest first. */
  readonly due: number;
  readonly closed: number;
  readonly failed: number;
  readonly items: ReadonlyArray<{ readonly id: string; readonly organization: string; readonly closed: boolean; readonly error?: string }>;
}

/**
 * Close every open decision whose `closes_at` has passed (all communities, or
 * the one whose slug or id is `org`), as the system. `dry`: list them, close
 * nothing. Runs at the start of the reminder tick, before the rules are
 * evaluated, so that tick's "closed" reminder carries the outcome.
 */
export async function closeDueDecisions(opts: { asOf?: Date; org?: string | null; dry?: boolean; limit?: number } = {}): Promise<AutoCloseResult> {
  const asOf = opts.asOf ?? new Date();
  const key = (opts.org ?? "").trim();
  const orgFilter = !key ? {} : /^[0-9a-f-]{36}$/i.test(key) ? { organization: { _eq: key } } : { organization: { slug: { _eq: key } } };
  const rows = (await getTypedDirectus().request(
    readItems("hoa_polls", {
      filter: { status: { _eq: "open" }, closes_at: { _nnull: true, _lte: asOf.toISOString() }, ...orgFilter },
      fields: ["id", "organization"],
      sort: ["closes_at"],
      limit: opts.limit ?? AUTO_CLOSE_LIMIT,
    } as any)
  )) as any[];
  const due = (rows ?? []).map((r) => ({ id: String(r.id), organization: String(typeof r.organization === "object" ? r.organization?.id : r.organization) }));
  if (opts.dry) return { due: due.length, closed: 0, failed: 0, items: due.map((d) => ({ ...d, closed: false })) };

  const items: Array<{ id: string; organization: string; closed: boolean; error?: string }> = [];
  // One after another: Directus serves requests in turn, and each close is a handful of them.
  for (const d of due) {
    try {
      const r = await closeDecision(d.organization, d.id, DEADLINE_ACTOR, { closedBy: "deadline" });
      items.push({ ...d, closed: r.closed });
    } catch (e: any) {
      console.error(`[decisions/auto-close] ${d.id} failed:`, e?.message ?? e);
      items.push({ ...d, closed: false, error: e?.message ?? String(e) });
    }
  }
  return { due: due.length, closed: items.filter((i) => i.closed).length, failed: items.filter((i) => i.error).length, items };
}
