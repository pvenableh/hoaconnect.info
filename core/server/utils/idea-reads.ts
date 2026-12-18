/**
 * The reads behind the idea routes (docs/spec-ideas.md, "Routes"), as batch
 * specs that ride with the caller's role context: one Directus request per
 * route for the caller's standing, the idea (or the list), its images,
 * history, the caller's support and whatever else the route needs. Directus
 * serves requests one after another, so the reads are one batch, never a
 * chain.
 *
 * No Directus policy reads or writes the idea collections: every row is read
 * with the app's token, with the community in the filter, so an idea of
 * another community is never found here (a 404). What a caller receives is
 * decided by core/shared/ideas/view.ts.
 *
 * `user_updated` is never read: an app-token write stamps the token's user,
 * and on an anonymous idea it would be one more place the author could leak.
 */
import type { H3Event } from "h3";
import type { BatchSpec, ReadSpec } from "./directus-graphql";
import type { RoleContext } from "#core/shared/roles/role-context";
import { canSeeIdea, canSeeIdeas, ideaViewerOf, type IdeaViewer } from "#core/shared/ideas/access";
import type { IdeaRowIn } from "#core/shared/ideas/view";
import { LINKED_IDEA_FIELDS } from "#core/shared/ideas/loop";

export const IDEA_FIELDS = [
  "id", "organization", "title", "body", "category.id", "category.label", "category.archived", "status", "status_note", "status_changed_at",
  "is_anonymous", "is_hidden", "hidden_reason", "support_count", "comment_count",
  "date_created", "date_updated",
  "user_created.id", "user_created.first_name", "user_created.last_name", "user_created.avatar",
  "decision.id", "decision.title", "decision.status", "decision.kind",
  "project.id", "project.title", "project.status", "project.member_visible",
] as const;

/** A report as the moderation section reads it: the idea's title, the reporter's and resolver's names, never the idea's author. */
export const IDEA_REPORT_FIELDS = [
  "id", "reason", "details", "status", "resolution_note", "resolved_at", "date_created",
  "idea.id", "idea.title", "idea.status", "idea.is_hidden", "idea.user_created",
  "reporter.id", "reporter.first_name", "reporter.last_name",
  "resolved_by.id", "resolved_by.first_name", "resolved_by.last_name",
] as const;

export const IDEA_CATEGORY_FIELDS = ["id", "organization", "label", "sort", "archived", "date_created"] as const;

export const IDEA_IMAGE_FIELDS = [
  "id", "hoa_ideas_id", "sort",
  "directus_files_id.id", "directus_files_id.type", "directus_files_id.filesize",
  "directus_files_id.width", "directus_files_id.height", "directus_files_id.tone",
] as const;

export const IDEA_EVENT_FIELDS = ["id", "idea", "from_status", "to_status", "note", "at", "actor.id", "actor.first_name", "actor.last_name"] as const;

/** The community's categories, every one (archived too: old ideas still show theirs). */
export function ideaCategoriesSpec(orgId: string): ReadSpec {
  return { collection: "hoa_idea_categories", filter: { organization: { _eq: orgId } }, fields: [...IDEA_CATEGORY_FIELDS], sort: ["sort"], limit: -1 };
}

/** One idea of THIS community. A foreign id misses. */
export function ideaSpec(orgId: string, ideaId: string): ReadSpec {
  return { collection: "hoa_ideas", filter: { id: { _eq: ideaId }, organization: { _eq: orgId } }, fields: [...IDEA_FIELDS], limit: 1 };
}

/** The images of one idea, or of several (the list's covers). */
export function ideaImagesSpec(orgId: string, ideaIds: string | readonly string[] | { organization: unknown }): ReadSpec {
  const ofIdea =
    typeof ideaIds === "string"
      ? { hoa_ideas_id: { id: { _eq: ideaIds }, organization: { _eq: orgId } } }
      : Array.isArray(ideaIds)
        ? { hoa_ideas_id: { id: { _in: [...ideaIds] }, organization: { _eq: orgId } } }
        : { hoa_ideas_id: { organization: { _eq: orgId } } };
  return { collection: "hoa_ideas_images", filter: ofIdea, fields: [...IDEA_IMAGE_FIELDS], sort: ["sort"], limit: -1 };
}

/** One idea's history, oldest first. */
export function ideaEventsSpec(orgId: string, ideaId: string): ReadSpec {
  return { collection: "hoa_idea_events", filter: { idea: { _eq: ideaId }, organization: { _eq: orgId } }, fields: [...IDEA_EVENT_FIELDS], sort: ["at"], limit: 500 };
}

/**
 * The caller's support rows in this community (by their account's membership,
 * since the membership id is only known once the role context is read), for
 * "you support this". One idea, or every idea.
 */
export function mySupportsSpec(orgId: string, userId: string, ideaId?: string): ReadSpec {
  return {
    collection: "hoa_idea_supports",
    filter: {
      organization: { _eq: orgId },
      member: { user: { _eq: userId }, organization: { _eq: orgId } },
      ...(ideaId ? { idea: { _eq: ideaId } } : {}),
    },
    fields: ["id", "idea", "member"],
    limit: -1,
  };
}

/** How many support one idea: the count `support_count` keeps. */
export function supportCountSpec(orgId: string, ideaId: string): BatchSpec {
  return { collection: "hoa_idea_supports", count: "*", filter: { idea: { _eq: ideaId }, organization: { _eq: orgId } } };
}

/** The ideas of this community that name `id` as their decision or project. */
export function linkedIdeasSpec(orgId: string, field: "decision" | "project", id: string): ReadSpec {
  return {
    collection: "hoa_ideas",
    filter: { organization: { _eq: orgId }, [field]: { _eq: id } },
    fields: [...LINKED_IDEA_FIELDS],
    sort: ["date_created"],
    limit: 20,
  };
}

/** The caller's OPEN report on one idea, if any. */
export function myOpenReportSpec(orgId: string, ideaId: string, userId: string): ReadSpec {
  return {
    collection: "hoa_idea_reports",
    filter: { idea: { _eq: ideaId }, organization: { _eq: orgId }, reporter: { _eq: userId }, status: { _eq: "open" } },
    fields: ["id"],
    limit: 1,
  };
}

/** The public filter of one idea's thread: not deleted, not an internal note. */
export function publicCommentsFilter(orgId: string, ideaId: string): Record<string, unknown> {
  return {
    organization: { _eq: orgId },
    target_collection: { _eq: "hoa_ideas" },
    target_id: { _eq: ideaId },
    status: { _neq: "deleted" },
    // `_neq: true` would drop a null in SQL; an unset flag is a public comment.
    _or: [{ is_internal: { _eq: false } }, { is_internal: { _null: true } }],
  };
}

/** Who wrote each public comment on one idea: the author's edit window closes on another's. */
export function ideaCommentersSpec(orgId: string, ideaId: string): ReadSpec {
  return { collection: "hoa_comments", filter: publicCommentsFilter(orgId, ideaId), fields: ["id", "user_created"], limit: -1 };
}

/** Public comments by anyone but the idea's author. */
export function othersCommentCount(rows: readonly any[] | undefined, authorId: string | null): number {
  return (rows ?? []).filter((c) => {
    const by = typeof c?.user_created === "object" ? c?.user_created?.id : c?.user_created;
    return !authorId || String(by ?? "") !== authorId;
  }).length;
}

/** A count batch's answer as a number. */
export function countOf(rows: readonly any[] | undefined): number {
  const n = Number(rows?.[0]?.count ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** `orgId`, else the community named by `slug`; 400 with neither. */
export async function ideasOrgId(input: { orgId?: unknown; slug?: unknown }): Promise<string> {
  const orgId = await resolveOrgId(input);
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId or slug is required" });
  return orgId;
}

/** A path id (`id`, or another name). 400 when it is missing. */
export function ideaParam(event: H3Event, name = "id"): string {
  const id = String(getRouterParam(event, name) ?? "").trim();
  if (!id) throw createError({ statusCode: 400, statusMessage: name === "id" ? "An idea id is required." : `A ${name} is required.` });
  return id;
}

export interface IdeaCaller<K extends string> {
  readonly userId: string;
  readonly viewer: IdeaViewer;
  readonly context: RoleContext;
  /** Project write access (Decided 8): admin, the `projects` grant, a helper holding it. */
  readonly projectWrite: boolean;
  readonly rows: Partial<Record<K, any[]>>;
}

/**
 * The caller and `extra` reads, with the role context, in ONE request: 401
 * without a session, 403 for anyone who may not see this community's ideas
 * (no membership, or a pending, inactive or archived one, and no office that
 * runs them).
 */
export async function readIdeasAs<K extends string>(event: H3Event, orgId: string, extra: Record<K, BatchSpec>): Promise<IdeaCaller<K>> {
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { context, rows } = await getRoleContextWith(event, orgId, extra);
  const viewer = ideaViewerOf(context, userId);
  if (!canSeeIdeas(viewer)) {
    throw createError({ statusCode: 403, statusMessage: "This community's ideas are for its active members." });
  }
  const projectWrite = context.hats.admin || (context.areas as any)?.projects?.canWork === true;
  return { userId, viewer, context, projectWrite, rows: rows as Partial<Record<K, any[]>> };
}

/** 403 unless the caller runs ideas. */
export function requireRunsIdeas(viewer: IdeaViewer, what = "This"): void {
  if (!viewer.runs) throw createError({ statusCode: 403, statusMessage: `${what} is for whoever runs this community's ideas.` });
}

/**
 * One idea for the caller with `extra` reads, in ONE request: as readIdeasAs,
 * then 404 for an idea of another community or one the caller may not see (a
 * hidden idea for anyone but its author and whoever runs ideas).
 */
export async function loadIdeaAs<K extends string>(
  event: H3Event,
  orgId: string,
  ideaId: string,
  extra: Record<K, BatchSpec>
): Promise<IdeaCaller<K> & { idea: IdeaRowIn }> {
  const caller = await readIdeasAs(event, orgId, { ...extra, idea_row: ideaSpec(orgId, ideaId) } as Record<K | "idea_row", BatchSpec>);
  const idea = (caller.rows as any).idea_row?.[0] as IdeaRowIn | undefined;
  if (!idea || !canSeeIdea(idea, caller.viewer)) {
    throw createError({ statusCode: 404, statusMessage: "No such idea in this community." });
  }
  return { ...caller, rows: caller.rows as Partial<Record<K, any[]>>, idea };
}

/** A body or query field as trimmed text, or undefined when absent. */
export function textField(v: unknown): string | undefined {
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : undefined;
}
