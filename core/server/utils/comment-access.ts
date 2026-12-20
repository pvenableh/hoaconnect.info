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
 *   hoa_projects       whoever works projects; members too when the project is
 *                      shown to members (`member_visible`), as on the resident
 *                      project page
 *   anything else  no one
 *
 * An internal note or a hidden comment is for that thread's staff alone.
 * Everything is read in ONE request. Fails closed: an unreadable answer is no one.
 *
 * The @ list offers people by the same rule (mentionablePeople), so it never
 * offers someone the mention would not reach.
 */
import type { ReadSpec } from "./directus-graphql";
import { helperAreasFrom } from "./access-snapshot";
import { meetingByIdSpec, meetingCommentsFor, meetingViewerOf } from "./meeting-audience";
import { decisionCommentsFor } from "./decision-comments";
import { ideaCommentsFor } from "./idea-comments";
import { displayName } from "#core/shared/members/display-name";
import { pickMembership, ROLE_MEMBERSHIP_FIELDS, serverRoleIds } from "./role-context";
import { canSeeDecision, decisionViewerOf } from "#core/shared/decisions/access";
import { canSeeIdea, ideaViewerOf } from "#core/shared/ideas/access";
import { isQuestion } from "#core/shared/decisions/questions";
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
  /** Decisions: a question or answer on one option. */
  option_id?: string | null;
  parent_comment?: unknown;
}

/** The fields each kind of target is decided on. A target missing here is read by no one. */
const TARGET_FIELDS: Record<string, readonly string[]> = {
  hoa_meetings: [], // meetingByIdSpec names its own
  hoa_polls: ["id", "kind", "status", "target_audience", "shared_at"],
  hoa_ideas: ["id", "status", "is_hidden", "user_created"],
  hoa_requests: ["id", "type", "submitted_by", "assigned_to", "member.user"],
  payment_requests: ["id", "member.user"],
  hoa_announcements: ["id", "status", "target_audience"],
  hoa_documents: ["id", "status"],
  hoa_projects: ["id", "member_visible"],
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
      // A question still to be answered is its asker's and whoever runs decisions'.
      if (isQuestion(comment) && !viewer.runs && idOf(comment.user_created) !== userId) return false;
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
      return open(target.member_visible === true, works("projects"));
    default:
      return false;
  }
}

interface Reader {
  userId: string;
  /** Their `hoa_members` row, with the login's id, role, and what `PERSON_FIELDS` adds. */
  membership: any;
  context: RoleContext;
}

/** What the @ list shows of a person, read only when it is asked for. */
const PERSON_FIELDS = ["first_name", "last_name", "user.first_name", "user.last_name", "user.email", "user.avatar"];

/**
 * The thread's record and the role context of each active member here: those
 * among `who`, or all of them. ONE request, with `extra` in it. Throws when unreadable.
 */
async function threadPeople(
  orgId: string,
  target: ReadSpec,
  who: readonly string[] | "everyone",
  fields: readonly string[] = [],
  extra: Record<string, ReadSpec> = {}
): Promise<{ target: any; people: Reader[]; extra: Record<string, any[]> }> {
  const now = new Date();
  const org = { _eq: orgId };
  const them = who === "everyone" ? {} : { user: { _in: [...who] } };
  const rows = (await readItemsBatch({
    ...extra,
    target,
    members: {
      collection: "hoa_members",
      filter: { organization: org, ...them, status: { _eq: "active" } },
      fields: [...ROLE_MEMBERSHIP_FIELDS, "user.id", "user.role", ...fields],
      limit: -1,
    },
    terms: {
      collection: "hoa_board_members",
      filter: { hoa_member: { organization: org, ...them }, status: { _eq: "published" } },
      fields: ["title", "hoa_member", "status", "term_start", "term_end"],
      limit: -1,
    },
    teams: {
      collection: "hoa_team_members",
      filter: { organization: org, ...them },
      fields: ["user", "team.id", "team.status", "team.organization"],
      limit: -1,
    },
    restrictions: {
      collection: "hoa_member_restrictions",
      filter: { member: { organization: org, ...them } },
      fields: ["member", "starts_at", "ends_at", "lifted_at"],
      limit: -1,
    },
    areaGrants: {
      collection: "hoa_area_grants",
      filter: { organization: org, _or: [{ ends_at: { _null: true } }, { ends_at: { _gt: now.toISOString() } }] },
      fields: ["id", "organization", "area", "member", "team", "starts_at", "ends_at"],
      limit: -1,
    },
  })) as Record<string, any[]>;

  const roles = serverRoleIds();
  const today = todayUtc(now);
  const byUser = new Map<string, any[]>();
  for (const m of rows.members ?? []) {
    const userId = idOf(m.user);
    if (userId) byUser.set(userId, [...(byUser.get(userId) ?? []), m]);
  }
  const people = [...byUser].map(([userId, memberships]): Reader => {
    const membership: any = pickMembership(memberships);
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
    return { userId, membership, context };
  });
  return { target: rows.target?.[0] ?? null, people, extra: rows };
}

/** The people among `userIds` who may read `comment`, a row of `orgId`. */
export async function commentReaders(orgId: string, comment: CommentAccessRow, userIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(userIds)];
  const spec = targetSpec(orgId, String(comment.target_collection ?? ""), String(comment.target_id ?? ""));
  if (!ids.length || !spec) return [];
  try {
    const { target, people } = await threadPeople(orgId, spec, ids);
    const readers = new Set(people.filter((p) => mayReadComment(comment, target, p)).map((p) => p.userId));
    return ids.filter((id) => readers.has(id));
  } catch (e) {
    console.warn("[comment-access] could not decide who may read a comment; nobody", (e as Error).message);
    return [];
  }
}

/** A person the @ list offers. */
export interface MentionablePerson {
  id: string;
  name: string;
  avatar: string | null;
  /** For the community's admins only, who read it anyway: members never read a neighbour's. */
  email?: string | null;
}

export interface Mentionable {
  /** Who may read the comment being edited, or a new public one; never the caller. By name. */
  people: MentionablePerson[];
  /**
   * The ids among them who may read an internal note here. Null for a caller
   * who may not read one: a resident is never told who is left out of what.
   */
  notes: string[] | null;
}

/**
 * Who a comment's @ list may offer the caller: the people an @mention in it
 * would reach, by the rule above. `commentId`: the comment being edited, judged
 * as it is stored (internal, hidden). Null when there is no such thread, or the
 * caller may not read it. Throws when unreadable.
 */
export async function mentionablePeople(
  orgId: string,
  thread: { collection: string; id: string; commentId?: string | null },
  caller: { userId: string; appAdmin: boolean }
): Promise<Mentionable | null> {
  const spec = targetSpec(orgId, thread.collection, thread.id);
  if (!spec) return null;
  const on = { target_collection: thread.collection, target_id: thread.id };
  const edited: ReadSpec = {
    collection: "hoa_comments",
    filter: {
      id: { _eq: thread.commentId },
      organization: { _eq: orgId },
      target_collection: { _eq: thread.collection },
      target_id: { _eq: thread.id },
      status: { _neq: "deleted" },
    },
    fields: ["id", "target_collection", "target_id", "is_internal", "is_hidden", "user_created"],
    limit: 1,
  };
  const { target, people, extra } = await threadPeople(orgId, spec, "everyone", PERSON_FIELDS, thread.commentId ? { edited } : {});
  const comment: CommentAccessRow | undefined = thread.commentId ? extra.edited?.[0] : { ...on, user_created: caller.userId };
  if (!target || !comment) return null;

  const note: CommentAccessRow = { ...on, is_internal: true, user_created: caller.userId };
  const me = people.find((p) => p.userId === caller.userId);
  const callerReads = (c: CommentAccessRow) => caller.appAdmin || (!!me && mayReadComment(c, target, me));
  if (!callerReads(comment)) return null;

  const offered = people.filter((p) => p.userId !== caller.userId && mayReadComment(comment, target, p));
  const admin = caller.appAdmin || me?.context.hats.admin === true;
  return {
    people: offered
      .map(({ userId, membership: m }) => ({
        id: userId,
        name: displayName(m, m.user),
        avatar: idOf(m.user?.avatar),
        ...(admin ? { email: (m.user?.email as string | null) ?? null } : {}),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    notes: callerReads(note) ? offered.filter((p) => mayReadComment(note, target, p)).map((p) => p.userId) : null,
  };
}
