/**
 * Sending the idea notices (docs/spec-ideas.md, "Notifications"): what each
 * says and who gets it is core/shared/ideas/notices.ts; this reads who runs
 * ideas and hands each notice to `notifyUsers` (the bell row and a push, never
 * email). Best-effort: a failed notice is logged and never fails the change
 * that caused it.
 *
 * **Who runs ideas** is read as batch specs (`ideaRunnerSpecs`) that ride in
 * the route's own request with the role context, never a read of their own:
 * Directus serves reads one after another.
 *
 *   author      category `request` (their idea moving is a reply to them)
 *   supporters  category `announcement` (news about an idea they follow)
 *   runners     category `request`, folded into ONE unread bell row per kind
 *               and community (`bellCollapse`): "3 new in Ideas"
 */
import type { ReadSpec } from "./directus-graphql";
import type { NotificationCategory } from "#core/shared/notifications/preferences";
import { ideaRunnerUserIds, newIdeaSubject, reportSubject, type IdeaNotice } from "#core/shared/ideas/notices";

type RunnerKey = "runner_members" | "runner_terms" | "runner_grants" | "runner_teams";

/** The reads behind `ideaRunnersFrom`, keyed so they can join any batch. */
export function ideaRunnerSpecs(orgId: string, now: string): Record<RunnerKey, ReadSpec> {
  return {
    runner_members: {
      collection: "hoa_members",
      filter: { organization: { _eq: orgId }, status: { _eq: "active" } },
      fields: ["id", "user", "status", "role", "manager_permissions"],
      limit: -1,
    },
    runner_terms: {
      collection: "hoa_board_members",
      filter: { hoa_member: { organization: { _eq: orgId } }, status: { _eq: "published" } },
      fields: ["hoa_member", "status", "term_start", "term_end"],
      limit: -1,
    },
    runner_grants: {
      collection: "hoa_area_grants",
      filter: { organization: { _eq: orgId }, area: { _eq: "feedback" }, _or: [{ ends_at: { _null: true } }, { ends_at: { _gt: now } }] },
      fields: ["id", "organization", "area", "member", "team", "starts_at", "ends_at"],
      limit: -1,
    },
    runner_teams: {
      collection: "hoa_team_members",
      filter: { organization: { _eq: orgId } },
      fields: ["user", "team.id", "team.status", "team.organization"],
      limit: -1,
    },
  };
}

/** Whoever runs ideas, from `ideaRunnerSpecs`' rows. */
export function ideaRunnersFrom(rows: Partial<Record<RunnerKey, any[]>>, orgId: string, now: string): string[] {
  const pub = useRuntimeConfig().public as Record<string, unknown>;
  return ideaRunnerUserIds({
    orgId,
    roles: { hoaAdmin: (pub.directusRoleHoaAdmin as string) || null, propertyManager: (pub.directusRolePropertyManager as string) || null },
    members: rows.runner_members ?? [],
    terms: rows.runner_terms ?? [],
    grants: rows.runner_grants ?? [],
    teamMembers: rows.runner_teams ?? [],
    now,
  });
}

const CATEGORY: Record<IdeaNotice["audience"], NotificationCategory> = {
  author: "request",
  supporters: "announcement",
  runners: "request",
};

/** Send one idea's notices (author and supporters): the bell row links the idea. Never throws. */
export async function sendIdeaNotices(orgId: string, ideaId: string, notices: readonly (IdeaNotice | null)[], actorUserId: string | null): Promise<number> {
  let sent = 0;
  for (const n of notices) {
    if (!n || !n.recipientUserIds.length) continue;
    try {
      const res = await notifyUsers({
        organizationId: orgId,
        recipientUserIds: [...n.recipientUserIds],
        category: CATEGORY[n.audience],
        subject: n.subject,
        message: n.message,
        collection: "hoa_ideas",
        item: ideaId,
        path: n.path,
        excludeUserId: actorUserId,
      });
      sent += res.bell;
    } catch (e) {
      console.warn("[ideas/notify] notice failed", (e as Error).message);
    }
  }
  return sent;
}

/**
 * Send a runners' notice, folded into one unread bell row per kind and
 * community: `kind` "new" (new ideas) or "report" (reported ideas). Never throws.
 */
export async function sendRunnerNotice(
  orgId: string,
  kind: "new" | "report",
  notice: IdeaNotice | null,
  title: string | null | undefined,
  actorUserId: string | null
): Promise<number> {
  if (!notice || !notice.recipientUserIds.length) return 0;
  try {
    const res = await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [...notice.recipientUserIds],
      category: CATEGORY.runners,
      subject: notice.subject,
      message: notice.message,
      collection: kind === "new" ? "hoa_ideas" : "hoa_idea_reports",
      item: `${kind === "new" ? "new" : "reported"}:${orgId}`,
      path: notice.path,
      excludeUserId: actorUserId,
      bellCollapse: { subjectFor: (count) => (kind === "new" ? newIdeaSubject(count, title) : reportSubject(count, title)) },
    });
    return res.bell;
  } catch (e) {
    console.warn("[ideas/notify] runner notice failed", (e as Error).message);
    return 0;
  }
}
