/**
 * The reads behind the decision routes (docs/spec-decisions.md, "Routes"), as
 * batch specs that ride with the caller's role context or access snapshot: one
 * Directus request for the decision, its options, every vote row, the frozen
 * eligibility list, the caller's own membership and unit links, and (for one
 * decision) its vote log. Directus serves requests one after another, so the
 * reads are one batch, never a chain.
 *
 * Every row is read with the app's token. Nothing here leaves on its own:
 * `decisionView` (core/shared/decisions/view.ts) decides what a caller sees.
 */
import type { H3Event } from "h3";
import type { BatchSpec } from "./directus-graphql";
import { RESIDENCY_UNIT_FIELDS, representsWithoutVote, standingFor } from "#core/shared/members/residency";
import { decisionView, type DecisionCaller, type DecisionItem, type DecisionRowsIn } from "#core/shared/decisions/view";
import { currentOwnedUnitIds, decisionViewerOf, type DecisionViewer } from "#core/shared/decisions/access";
import { costShareOf, type CostShare } from "#core/shared/decisions/cost-share";
import type { OwnerLinkRow } from "#core/shared/decisions/records";
import { optionsLocked } from "#core/shared/decisions/editing";
import { decisionCommentsFor, decisionCommentsSpec } from "./decision-comments";
import { optionQuestionsFor, type OptionQuestion } from "#core/shared/decisions/questions";
import { decisionFileSpecs } from "./decision-files";
import { linkedIdeasSpec } from "./idea-reads";
import { linkedIdeaOut } from "#core/shared/ideas/loop";
import { meetingViewerOf } from "#core/server/utils/meeting-audience";
import { trackApprovalsSpec, TRACK_IDEA_FIELDS } from "./track-reads";
import { trackFacts } from "#core/shared/track/facts";
import type { TrackFacts } from "#core/shared/track/stage";

export const DECISION_FIELDS = [
  "id", "kind", "status", "title", "description", "body", "cover_image", "allow_multiple", "is_anonymous",
  "target_audience", "results_visibility", "closes_at", "opened_at", "closed_at", "quorum_percent",
  "threshold_percent", "threshold_base", "weighting", "eligible_units", "eligible_weight", "organization",
  "date_created", "shared_at",
] as const;

const COVER_FIELDS = ["cover_image.id", "cover_image.type", "cover_image.title", "cover_image.filename_download", "cover_image.width", "cover_image.height", "cover_image.tone"] as const;

export const OPTION_FIELDS = ["id", "poll", "key", "sort", "label", "summary", "tags", "cost", "cost_note"] as const;
const VOTE_FIELDS = [
  "id", "poll", "option_id", "user", "unit", "cast_by.id", "cast_by.first_name", "cast_by.last_name",
  "date_created", "date_updated",
] as const;
export const ELIGIBLE_FIELDS = ["poll", "unit", "unit_number", "weight"] as const;
const LOG_FIELDS = ["poll", "unit", "member.id", "member.first_name", "member.last_name", "action", "option_ids", "at"] as const;
/** The caller's membership: residency, unit links (with the unit) and the name co-owners are told. */
const ME_FIELDS = ["id", "status", "first_name", "last_name", "member_type", ...RESIDENCY_UNIT_FIELDS, "units.unit_id", "units.can_vote"] as const;

export type DecisionKey = "dec_poll" | "dec_options" | "dec_votes" | "dec_eligible" | "dec_me" | "dec_log" | "dec_images" | "dec_attachments" | "dec_units";
export type DecisionListKey = "dec_options" | "dec_votes" | "dec_eligible" | "dec_me";

/** The caller's membership in `org`. */
export function meSpec(userId: string, org: Record<string, unknown>): BatchSpec {
  return { collection: "hoa_members", filter: { user: { _eq: userId }, organization: org }, fields: [...ME_FIELDS], limit: 10 };
}

/** One decision of THIS community and everything its view needs. A foreign id misses. */
export function decisionSpecs(orgId: string, pollId: string, userId: string): Record<DecisionKey, BatchSpec> {
  const org = { _eq: orgId };
  const ofPoll = { poll: { _eq: pollId }, organization: org };
  return {
    // The cover with its file's fields: one decision's page shows it.
    dec_poll: { collection: "hoa_polls", filter: { id: { _eq: pollId }, organization: org }, fields: [...DECISION_FIELDS.filter((f) => f !== "cover_image"), ...COVER_FIELDS], limit: 1 },
    dec_options: { collection: "hoa_poll_options", filter: ofPoll, fields: [...OPTION_FIELDS], sort: ["sort"], limit: -1 },
    dec_votes: { collection: "hoa_poll_votes", filter: ofPoll, fields: [...VOTE_FIELDS], limit: -1 },
    dec_eligible: { collection: "hoa_poll_eligible_units", filter: ofPoll, fields: [...ELIGIBLE_FIELDS], limit: -1 },
    dec_me: meSpec(userId, org),
    // For an owner's share of an option's cost (core/shared/decisions/cost-share.ts).
    dec_units: { collection: "hoa_units", filter: { organization: org, status: { _eq: "active" } }, fields: ["id", "status", "voting_weight"], limit: -1 },
    dec_log: { collection: "hoa_poll_vote_log", filter: ofPoll, fields: [...LOG_FIELDS], sort: ["-at"], limit: 500 },
    ...decisionFileSpecs(orgId, pollId),
  };
}

/**
 * The list's extra reads: options, votes and eligibility of every decision in
 * the community with one of `statuses`, and the caller's membership. `org` as
 * pollListSpecs takes it (by id, or by slug).
 */
export function decisionListSpecs(userId: string, statuses: readonly string[], org: Record<string, unknown>): Record<DecisionListKey, BatchSpec> {
  const ofPolls = { poll: { organization: org, status: { _in: [...statuses] } } };
  return {
    dec_options: { collection: "hoa_poll_options", filter: ofPolls, fields: [...OPTION_FIELDS], sort: ["sort"], limit: -1 },
    // No names on the list: nobody's choice is shown there with who set it.
    dec_votes: { collection: "hoa_poll_votes", filter: ofPolls, fields: ["id", "poll", "option_id", "user", "unit", "date_created", "date_updated"], limit: -1 },
    dec_eligible: { collection: "hoa_poll_eligible_units", filter: ofPolls, fields: [...ELIGIBLE_FIELDS], limit: -1 },
    dec_me: meSpec(userId, org),
  };
}

export type OpenKey = "dec_poll" | "dec_options" | "dec_stale" | "dec_units" | "dec_owners";

/** The reads `POST /:id/open` needs, as one batch with the role context: the draft, its options, any eligibility rows a failed open left, the active units with their weights and their owner links. A foreign id misses. */
export function openSpecs(orgId: string, pollId: string): Record<OpenKey, BatchSpec> {
  const org = { _eq: orgId };
  const ofPoll = { poll: { _eq: pollId }, organization: org };
  return {
    dec_poll: { collection: "hoa_polls", filter: { id: { _eq: pollId }, organization: org }, fields: [...DECISION_FIELDS], limit: 1 },
    dec_options: { collection: "hoa_poll_options", filter: ofPoll, fields: [...OPTION_FIELDS], sort: ["sort"], limit: -1 },
    // Rows left by an open that failed half-way: replaced, never added to.
    dec_stale: { collection: "hoa_poll_eligible_units", filter: ofPoll, fields: ["id"], limit: -1 },
    dec_units: {
      collection: "hoa_units",
      filter: { organization: org, status: { _eq: "active" } },
      fields: ["id", "unit_number", "status", "voting_weight"],
      limit: -1,
    },
    dec_owners: {
      collection: "hoa_member_units",
      filter: { unit_id: { organization: org, status: { _eq: "active" } }, member_type: { _in: ["owner", "representative"] } },
      fields: ["unit_id", "member_type", "can_vote", "end_date", "status", "member_id.status"],
      limit: -1,
    },
  };
}

/** The caller's active membership row among `me` rows, else the first. */
export function membershipOf(rows: readonly any[] | undefined): any | null {
  const all = rows ?? [];
  return all.find((m) => m?.status === "active") ?? all[0] ?? null;
}

/** The caller's unit links from their membership row. */
export function linksOf(member: any | null): OwnerLinkRow[] {
  return ((member?.units ?? []) as any[]).filter((l) => l && typeof l === "object") as OwnerLinkRow[];
}

/** The caller for decisionView. */
export function decisionCaller(viewer: DecisionViewer, userId: string | null, meRows: readonly any[] | undefined, now = new Date()): DecisionCaller {
  const member = membershipOf(meRows);
  const active = member?.status === "active" ? member : null;
  // A representative sees as an owner; whether they vote is on their links, read only here.
  const who = active && representsWithoutVote(active, { asOf: now }) ? { ...viewer, noVote: true } : viewer;
  return { viewer: who, userId, memberId: active?.id ? String(active.id) : null, links: active ? linksOf(active) : [], now };
}

/**
 * The viewer from the poll access the list route already answers, and the
 * caller's membership row for residency. The same answer decisionViewerOf
 * gives from a role context: runs = admin, board or `feedback`.
 */
export function viewerFromPollAccess(
  access: { canManage: boolean; isMember: boolean; isBoard: boolean },
  meRows: readonly any[] | undefined
): DecisionViewer {
  const member = membershipOf(meRows);
  const active = access.isMember && member?.status === "active";
  return {
    runs: access.canManage,
    active,
    residency: active ? (standingFor(member) ?? "none") : "none",
    board: access.isBoard,
  };
}

/** The rows for one decision, from the list's batch. */
export function rowsForDecision(poll: any, read: Partial<Record<DecisionListKey | DecisionKey, any[]>>): DecisionRowsIn {
  const id = String(poll.id);
  const mine = (rows: any[] | undefined) => (rows ?? []).filter((r) => String(typeof r?.poll === "object" ? r?.poll?.id : r?.poll) === id);
  return {
    decision: poll,
    options: mine(read.dec_options),
    votes: mine(read.dec_votes),
    eligible: mine(read.dec_eligible),
    log: read.dec_log ? mine(read.dec_log) : undefined,
    files: read.dec_images || read.dec_attachments ? { images: read.dec_images ?? [], attachments: read.dec_attachments ?? [] } : undefined,
  };
}

/** The decision id in the path. 400 when it is missing. */
export function decisionParam(event: H3Event): string {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, statusMessage: "A decision id is required." });
  return id;
}

export interface LoadedDecision {
  readonly orgId: string;
  readonly userId: string;
  readonly session: any;
  readonly viewer: DecisionViewer;
  /** Reading on a manager or helper grant, with no seat, office or active membership. */
  readonly viaGrant: boolean;
  readonly caller: DecisionCaller;
  /** The caller's membership row (name, links), when they have one. */
  readonly me: any | null;
  readonly rows: DecisionRowsIn;
  readonly view: DecisionItem;
  /** An owner's part of an option's cost; null for anyone else. Beside the view, which lists and page blocks share. */
  readonly costShare: CostShare | null;
  /** The questions on its options this caller may read (`withIdea` only, the page's read). */
  readonly questions: readonly OptionQuestion[];
  /** The idea this decision was put from, as the caller may see it (`withIdea` only; else null). */
  readonly idea: { id: string; title: string } | null;
  /** What this caller may know of the decision's track (`withIdea` only; else null). */
  readonly track: TrackFacts | null;
}

/**
 * One decision for the caller, read in ONE request with their role context:
 * 401 without a session, 403 with no live membership here (and no office that
 * runs decisions), 404 for a decision of another community, a draft for a
 * member, or one whose audience does not reach them.
 *
 * `withIdea` adds the From-an-idea read to the same request: the idea of this
 * community that names the decision (a hidden one only for whoever runs
 * ideas, the same people who run decisions, and its author).
 */
export async function loadDecision(
  event: H3Event,
  orgId: string,
  pollId: string,
  now = new Date(),
  opts: { withIdea?: boolean } = {}
): Promise<LoadedDecision> {
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const specs: Record<string, BatchSpec> = decisionSpecs(orgId, pollId, userId);
  if (opts.withIdea) {
    specs.dec_idea = { ...linkedIdeasSpec(orgId, "decision", pollId), fields: [...TRACK_IDEA_FIELDS] };
    specs.dec_approvals = trackApprovalsSpec(orgId, { decision: { _eq: pollId } }, { idea: { decision: { _eq: pollId } } });
  }
  if (opts.withIdea) {
    const comments = decisionCommentsSpec(orgId, pollId);
    specs.dec_questions = { ...comments, filter: { ...comments.filter, option_id: { _nnull: true } } };
  }
  const { context, allowed, rows } = await getRoleContextWith(event, orgId, specs);
  const viewer = decisionViewerOf(context);
  if (!allowed && !viewer.runs) {
    throw createError({ statusCode: 403, statusMessage: "This community's decisions are for its members." });
  }
  const poll = rows.dec_poll?.[0];
  const notFound = () => createError({ statusCode: 404, statusMessage: "No such decision in this community." });
  if (!poll) throw notFound();
  const caller = decisionCaller(viewer, userId, rows.dec_me, now);
  const decisionRows = rowsForDecision(poll, rows);
  const view = decisionView(decisionRows, caller);
  if (!view) throw notFound();
  const idea = opts.withIdea ? linkedIdeaOut((rows as Record<string, any[]>).dec_idea, { runs: viewer.runs, userId: userId || null }) : null;
  let track: TrackFacts | null = null;
  if (opts.withIdea) {
    const ideas = (rows as Record<string, any[]>).dec_idea ?? [];
    // The idea the page names; else the first linked one, which the facts keep back.
    const ideaRow = ideas.find((r) => String(r?.id) === idea?.id) ?? ideas[0];
    track = trackFacts(
      { idea: ideaRow, decision: { row: poll, view }, approvals: (rows as Record<string, any[]>).dec_approvals },
      { runs: viewer.runs, userId: userId || null, seesProjects: viewer.runs, meetings: meetingViewerOf(context) }
    );
  }
  return {
    orgId,
    userId,
    session,
    viewer: caller.viewer,
    viaGrant: viewer.runs && !context.hats.admin && !context.hats.board && !context.active,
    caller,
    me: membershipOf(rows.dec_me),
    rows: decisionRows,
    view,
    // Owners only: a tenant's or representative's links are not owner links.
    costShare: costShareOf(rows.dec_units ?? [], currentOwnedUnitIds(caller.links, now)),
    idea,
    track,
    questions: optionQuestionsFor(decisionCommentsFor((rows as Record<string, any[]>).dec_questions ?? [], viewer, userId), viewer, userId),
  };
}

/** `orgId`, else the community named by `slug`; 400 with neither. */
export async function decisionOrgId(input: { orgId?: unknown; slug?: unknown }): Promise<string> {
  const orgId = await resolveOrgId(input);
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId or slug is required" });
  return orgId;
}

/**
 * A decision whoever runs decisions is about to change, read with their role
 * context and `extra` specs in ONE request: 403 for anyone else, 404 for a
 * decision of another community, and (with `draftOnly`) 409 `locked` once it
 * is open, because its options were voted on as they stood
 * (core/shared/decisions/editing.ts).
 */
export async function loadDecisionToEdit<K extends string>(
  event: H3Event,
  orgId: string,
  pollId: string,
  extra: Record<K, BatchSpec>,
  opts: { draftOnly: boolean }
): Promise<{ poll: any; rows: Partial<Record<K, any[]>>; userId: string; session: any }> {
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { context, rows } = await getRoleContextWith(event, orgId, {
    ...extra,
    dec_poll: { collection: "hoa_polls", filter: { id: { _eq: pollId }, organization: { _eq: orgId } }, fields: [...DECISION_FIELDS], limit: 1 },
  } as Record<K | "dec_poll", BatchSpec>);
  if (!decisionViewerOf(context).runs) {
    throw createError({ statusCode: 403, statusMessage: "Only whoever runs this community's decisions edits one." });
  }
  const poll = (rows as any).dec_poll?.[0];
  if (!poll) throw createError({ statusCode: 404, statusMessage: "No such decision in this community." });
  if (opts.draftOnly) {
    const locked = optionsLocked(poll);
    if (locked) throw createError({ statusCode: 409, statusMessage: locked.sentence, data: { reason: locked.reason } });
  }
  return { poll, rows: rows as Partial<Record<K, any[]>>, userId, session };
}
