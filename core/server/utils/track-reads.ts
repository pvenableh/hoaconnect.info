/**
 * The track's reads (docs/spec-decision-track.md, "Slice 3"), as batch specs
 * that ride with a page's own read where the ids are known. Every row is read
 * with the app's token; core/shared/track/facts.ts decides what a caller is
 * told. No vote on a board approval is ever read here.
 */
import type { ReadSpec } from "./directus-graphql";
import { DECISION_FIELDS, ELIGIBLE_FIELDS, OPTION_FIELDS } from "./decision-reads";
import { decisionView } from "#core/shared/decisions/view";
import { decisionViewerOf } from "#core/shared/decisions/access";
import type { RoleContext } from "#core/shared/roles/role-context";
import type { TrackDecisionIn } from "#core/shared/track/facts";

export const TRACK_APPROVAL_FIELDS = [
  "id", "status", "method", "yes", "no", "decided_at", "date_created", "decision", "idea",
  "project.id", "project.title", "project.status", "project.member_visible",
  "meeting.id", "meeting.title", "meeting.meeting_date", "meeting.is_published", "meeting.target_audience",
  "decided_by.first_name", "decided_by.last_name",
] as const;

export const TRACK_IDEA_FIELDS = [
  "id", "title", "status", "is_hidden", "user_created", "date_created", "decision",
  "project.id", "project.title", "project.status", "project.member_visible",
] as const;

/** A track's approvals, newest first. `match` is one or more relation filters. */
export function trackApprovalsSpec(orgId: string, ...match: Record<string, unknown>[]): ReadSpec {
  return {
    collection: "hoa_board_approvals",
    filter: { organization: { _eq: orgId }, ...(match.length > 1 ? { _or: match } : match[0]) },
    fields: [...TRACK_APPROVAL_FIELDS],
    sort: ["-date_created"],
    limit: 10,
  };
}

/** What a decision's turnout and outcome are read from, for a page that is not the decision's. */
export function trackDecisionSpecs(orgId: string, pollId: string): Record<"trk_poll" | "trk_options" | "trk_votes" | "trk_eligible", ReadSpec> {
  const ofPoll = { poll: { _eq: pollId }, organization: { _eq: orgId } };
  return {
    trk_poll: { collection: "hoa_polls", filter: { id: { _eq: pollId }, organization: { _eq: orgId } }, fields: [...DECISION_FIELDS], limit: 1 },
    trk_options: { collection: "hoa_poll_options", filter: ofPoll, fields: [...OPTION_FIELDS], sort: ["sort"], limit: -1 },
    trk_votes: { collection: "hoa_poll_votes", filter: ofPoll, fields: ["id", "poll", "option_id", "user", "unit"], limit: -1 },
    trk_eligible: { collection: "hoa_poll_eligible_units", filter: ofPoll, fields: [...ELIGIBLE_FIELDS], limit: -1 },
  };
}

/** The decision as this caller may see it: `decisionView`'s answer, so the same audience and results rules. */
export function trackDecisionIn(rows: Partial<Record<string, any[]>>, context: RoleContext, userId: string | null): TrackDecisionIn | null {
  const row = rows.trk_poll?.[0];
  if (!row) return null;
  const view = decisionView(
    { decision: row, options: rows.trk_options ?? [], votes: rows.trk_votes ?? [], eligible: rows.trk_eligible ?? [] },
    { viewer: decisionViewerOf(context), userId, memberId: context.membershipId ?? null, links: [], now: new Date() }
  );
  return { row, view };
}
