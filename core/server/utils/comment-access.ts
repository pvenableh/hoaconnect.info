/**
 * Which of these people may read this comment, so an @mention or an internal
 * note notifies no one who could not open it.
 *
 * `hoa_comments.mentioned_users` is written from the browser, so it names
 * anyone at all. The answer here is the one each thread's own reads give, asked
 * about other people instead of the caller: every person's role context is
 * resolved from their rows (resolveRoleContext) and handed to the same rule
 * the routes use.
 *
 *   anyone         an ACTIVE member of the comment's community
 *   hoa_meetings   the meeting's audience (meetingVisibleTo)
 *   hoa_polls      the decision's (canSeeDecision)
 *   hoa_ideas      the idea's (canSeeIdea: a hidden one, its author and runners)
 *   hoa_requests   its submitter, the member it is about, its assignee, and
 *                  whoever works it (inquiries; violations for a violation)
 *   payment_requests   the member charged, an admin, a board seat
 *   hoa_announcements  published, and the audience reaches them
 *   hoa_documents      published
 *   hoa_projects       whoever works projects (the assistant's notes; no page
 *                      shows members a project's comments)
 *   anything else  no one
 *
 * An internal note or a hidden comment is for that thread's staff alone.
 * Everything is read in ONE request. Fails closed: an unreadable answer is no one.
 */
import type { ReadSpec } from "./directus-graphql";
import { helperAreasFrom } from "./access-snapshot";
import { meetingByIdSpec, meetingCommentsFor, meetingViewerOf } from "./meeting-audience";
import { decisionCommentsFor } from "./decision-comments";
import { ideaCommentsFor } from "./idea-comments";
import { pickMembership, ROLE_MEMBERSHIP_FIELDS, serverRoleIds } from "./role-context";
import { canSeeDecision, decisionViewerOf } from "#core/shared/decisions/access";
import { canSeeIdea, ideaViewerOf } from "#core/shared/ideas/access";
import { meetingVisibleTo } from "#core/shared/meetings/audience";
import { reachesRecipient } from "#core/shared/home/acknowledgments";
import { isCurrentBoardTerm, resolveRoleContext, todayUtc, type RoleContext } from "#core/shared/roles/role-context";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : v.id ? String(v.id) : null);

/** The comment, as far as who may read it goes. */
export interface CommentAccessRow {
  target_collection?: string | null;
  target_id?: string | null;
  is_internal?: boolean | null;
  is_hidden?: boolean | null;
  user_created?: unknown;
}

/** The fields each kind of target is decided on. A target missing here is read by no one. */
const TARGET_FIELDS: Record<string, readonly string[]> = {
  hoa_meetings: [], // meetingByIdSpec names its own
  hoa_polls: ["id", "kind", "status", "target_audience"],
  hoa_ideas: ["id", "status", "is_hidden", "user_created"],
  hoa_requests: ["id", "type", "submitted_by", "assigned_to", "member.user"],
  payment_requests: ["id", "member.user"],
  hoa_announcements: ["id", "status", "target_audience"],
  hoa_documents: ["id", "status"],
  hoa_projects: ["id"],
};

function targetSpec(orgId: string, collection: string, id: string): ReadSpec | null {
  const fields = Object.hasOwn(TARGET_FIELDS, collection) ? TARGET_FIELDS[collection] : undefined;
  if (!fields) return null;
  if (collection === "hoa_meetings") return meetingByIdSpec(orgId, id);
  return { collection, filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields, limit: 1 };
}

/** May this person, an active member here, read the comment on `target`? */
export function mayReadComment(comment: CommentAccessRow, target: any, who: { userId: string; context: RoleContext }): boolean {
  const { userId, context } = who;
  if (!target || !context.active) return false;
  const admin = context.hats.admin;
  const works = (area: keyof RoleContext["areas"]) => context.areas[area]?.canWork === true;
  // Outside the routed threads: staff read every comment, anyone else the public ones.
  const open = (seesTarget: boolean, staff: boolean) =>
    staff || (seesTarget && comment.is_internal !== true && (comment.is_hidden !== true || idOf(comment.user_created) === userId));

  switch (comment.target_collection) {
    case "hoa_meetings": {
      const viewer = meetingViewerOf(context);
      return meetingVisibleTo(target, viewer) && meetingCommentsFor([comment], viewer, userId).length > 0;
    }
    case "hoa_polls": {
      const viewer = decisionViewerOf(context);
      return canSeeDecision(target, viewer) && decisionCommentsFor([comment], viewer, userId).length > 0;
    }
    case "hoa_ideas": {
      const viewer = ideaViewerOf(context, userId);
      return canSeeIdea(target, viewer) && ideaCommentsFor([comment], viewer, userId).length > 0;
    }
    case "hoa_requests": {
      const theirs = [target.submitted_by, target.assigned_to, target.member?.user].some((u) => idOf(u) === userId);
      return open(theirs, works("inquiries") || (target.type === "violation" && works("violations")));
    }
    case "payment_requests":
      return open(idOf(target.member?.user) === userId || context.hats.board, admin);
    case "hoa_announcements":
      return open(target.status === "published" && reachesRecipient(target.target_audience, { residency: context.residency, board: context.hats.board }), admin);
    case "hoa_documents":
      return open(target.status === "published", admin);
    case "hoa_projects":
      return works("projects");
    default:
      return false;
  }
}

/** The people among `userIds` who may read `comment`, a row of `orgId`. */
export async function commentReaders(orgId: string, comment: CommentAccessRow, userIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(userIds)];
  const target = targetSpec(orgId, String(comment.target_collection ?? ""), String(comment.target_id ?? ""));
  if (!ids.length || !target) return [];

  const now = new Date();
  const them = { _in: ids };
  const org = { _eq: orgId };
  try {
    const rows = await readItemsBatch({
      target,
      members: {
        collection: "hoa_members",
        filter: { organization: org, user: them, status: { _eq: "active" } },
        fields: [...ROLE_MEMBERSHIP_FIELDS, "user.id", "user.role"],
        limit: -1,
      },
      terms: {
        collection: "hoa_board_members",
        filter: { hoa_member: { organization: org, user: them }, status: { _eq: "published" } },
        fields: ["title", "hoa_member", "status", "term_start", "term_end"],
        limit: -1,
      },
      teams: {
        collection: "hoa_team_members",
        filter: { organization: org, user: them },
        fields: ["user", "team.id", "team.status", "team.organization"],
        limit: -1,
      },
      restrictions: {
        collection: "hoa_member_restrictions",
        filter: { member: { organization: org, user: them } },
        fields: ["member", "starts_at", "ends_at", "lifted_at"],
        limit: -1,
      },
      areaGrants: {
        collection: "hoa_area_grants",
        filter: { organization: org, _or: [{ ends_at: { _null: true } }, { ends_at: { _gt: now.toISOString() } }] },
        fields: ["id", "organization", "area", "member", "team", "starts_at", "ends_at"],
        limit: -1,
      },
    });
    const row = rows.target?.[0];
    if (!row) return [];

    const roles = serverRoleIds();
    const today = todayUtc(now);
    return ids.filter((userId) => {
      const membership: any = pickMembership((rows.members ?? []).filter((m) => idOf(m.user) === userId));
      if (!membership) return false;
      const terms = (rows.terms ?? []).filter((t) => idOf(t.hoa_member) === membership.id && isCurrentBoardTerm(t, today));
      const helperAreas = helperAreasFrom(
        {
          userId,
          orgId,
          mine: [membership],
          teams: (rows.teams ?? []).filter((t) => idOf(t.user) === userId),
          restrictions: rows.restrictions ?? [],
          areaGrants: rows.areaGrants ?? [],
        },
        now
      );
      const context = resolveRoleContext(membership, terms, null, { userId, globalRoleId: idOf(membership.user?.role), roles, orgId, helperAreas });
      return mayReadComment(comment, row, { userId, context });
    });
  } catch (e) {
    console.warn("[comment-access] could not decide who may read a comment; nobody", (e as Error).message);
    return [];
  }
}
