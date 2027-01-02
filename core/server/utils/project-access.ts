/**
 * Project-module access checks (server-side enforcement).
 *
 * Same "elevated server route" doctrine as board/manager access: Directus
 * policies are only the org-scoped ceiling (admin full CRUD, member
 * read-only on member_visible rows). WHO may write projects is decided here:
 *
 *   write = org admin
 *         ∪ property manager with the `projects` grant
 *         ∪ team LEAD of the project's owning team
 *
 *   elevated read (sees non-member_visible projects + budget fields)
 *         = write set ∪ any team member in the org
 *
 * One more reader: a board seat reads the hidden project they made
 * (`readsOwnProject`), as a member reads a shown one.
 *
 * Members (non-elevated) read through these routes too — filtered to
 * member_visible projects with budget fields stripped — so the rules live in
 * exactly one place.
 */
import type { H3Event } from "h3";
import { readItems } from "@directus/sdk";
import { randomBytes } from "node:crypto";
import { boardTitleToActor, hasCapability } from "#core/shared/permissions";
import { accessSnapshot } from "./access-snapshot";

export interface ProjectAccess {
  userId: string;
  /** sees all projects + budget fields, may write per `canWrite` */
  elevated: boolean;
  /** admin or PM-with-grant — may write ANY project in the org */
  canWriteAll: boolean;
  /** team ids where the caller is LEAD (may write that team's projects) */
  leadTeamIds: string[];
  /** team ids where the caller is a member (elevated read) */
  teamIds: string[];
}

/**
 * Resolve the caller's project access for an org. Requires org membership
 * (throws 403 otherwise). Never throws for plain members — they get
 * non-elevated read access.
 */
export async function getProjectAccess(event: H3Event, organizationId: string): Promise<ProjectAccess> {
  const { userId } = await requireAuthenticatedUser(event);
  // The caller's whole standing, as one request: the membership, admin,
  // manager-grant and helper checks below and the team rows all answer from it.
  const snapshot = await accessSnapshot(event, organizationId);
  await requireMembership(event, organizationId);

  const admin = await checkAdminAccess(event, organizationId);
  let canWriteAll = admin.isAdmin;

  if (!canWriteAll) {
    const grants = await getManagerGrants(event, organizationId);
    if (grants && grants.projects === true) canWriteAll = true;
  }
  if (!canWriteAll) {
    // A helper or committee holding `projects` (docs/spec-delegation.md). The
    // expense routes do not read this: they keep requireAdminOrManagerGrant,
    // because money stays with admins and managers.
    if ((await getHelperAreas(event, organizationId)).includes("projects")) canWriteAll = true;
  }

  let leadTeamIds: string[] = [];
  let teamIds: string[] = [];
  try {
    // The snapshot's team rows are the caller's rows in this org (its `team`
    // expanded); without a snapshot, the read this always made.
    const rows = snapshot
      ? snapshot.teams
      : await getTypedDirectus().request(
          readItems("hoa_team_members", {
            filter: {
              user: { _eq: userId },
              organization: { _eq: organizationId },
            },
            fields: ["team", "role"],
            limit: 50,
          })
        );
    teamIds = (rows || []).map((r: any) => (typeof r.team === "string" ? r.team : r.team?.id)).filter(Boolean);
    leadTeamIds = (rows || [])
      .filter((r: any) => r.role === "lead")
      .map((r: any) => (typeof r.team === "string" ? r.team : r.team?.id))
      .filter(Boolean);
  } catch (e) {
    console.error("[project-access] team lookup failed:", e);
  }

  return {
    userId,
    elevated: canWriteAll || teamIds.length > 0,
    canWriteAll,
    leadTeamIds,
    teamIds,
  };
}

/**
 * Authorize a project WRITE (create/update/delete, plus events/tasks under
 * it). For an existing project pass `projectTeamId` (the project's owning
 * team) so team leads of that team qualify. Throws 403 otherwise.
 */
export async function requireProjectsWrite(
  event: H3Event,
  organizationId: string,
  projectTeamId?: string | null
): Promise<ProjectAccess> {
  const access = await getProjectAccess(event, organizationId);
  if (access.canWriteAll) return access;
  if (projectTeamId && access.leadTeamIds.includes(projectTeamId)) return access;
  throw createError({ statusCode: 403, message: "Not authorized to manage projects" });
}

export interface PaperWizardAccess {
  userId: string;
  /** May use the wizard on any project, and on a new one with or without a team. */
  anyProject: boolean;
  /** Teams the caller leads: all a lead without `anyProject` may use it for. */
  leadTeamIds: string[];
}

/**
 * Who may use the paper wizard (docs/plan-contract-to-project.md §3, choice 1):
 * whoever may write any project (admin, a manager with `projects`, a helper or
 * committee holding `projects`), every board seat, and a team lead for their
 * own team's projects. A board seat's write goes no further than what the
 * wizard makes: getProjectAccess and requireProjectsWrite do not read this.
 *
 * `project` is the existing project being added to. Leave it out for a paper
 * with no project yet (reading it, or a new one): a lead of any team passes,
 * and the caller must then keep their new project on a team in `leadTeamIds`.
 */
export async function requirePaperWizard(
  event: H3Event,
  organizationId: string,
  project?: { team: string | null }
): Promise<PaperWizardAccess> {
  const access = await getProjectAccess(event, organizationId);
  const anyProject = access.canWriteAll || !!(await getBoardSeatActor(event, organizationId));
  const leads = project ? !!project.team && access.leadTeamIds.includes(project.team) : access.leadTeamIds.length > 0;
  if (!anyProject && !leads) throw createError({ statusCode: 403, message: "Not authorized to add a contract or proposal" });
  return { userId: access.userId, anyProject, leadTeamIds: access.leadTeamIds };
}

/**
 * Authorize a milestone APPROVE/REJECT. Broader than a plain project write:
 * project owners (admin / PM-with-projects-grant / the project's team lead) may
 * decide, AND so may the executive board offices (president / VP) via the
 * `milestone:approve` capability — board oversight that doesn't require project
 * write rights. Throws 403 otherwise.
 */
export async function requireMilestoneApprove(
  event: H3Event,
  organizationId: string,
  projectTeamId?: string | null
): Promise<{ userId: string; via: "project" | "board" }> {
  const access = await getProjectAccess(event, organizationId);
  if (access.canWriteAll || (projectTeamId && access.leadTeamIds.includes(projectTeamId))) {
    return { userId: access.userId, via: "project" };
  }
  const office = await getBoardPosition(event, organizationId);
  const actor = boardTitleToActor(office);
  if (actor && hasCapability([actor], "milestone:approve")) {
    return { userId: access.userId, via: "board" };
  }
  throw createError({ statusCode: 403, message: "Not authorized to approve milestones" });
}

/**
 * Whoever made a project may open it while it is hidden from residents
 * (the paper wizard makes a proposal's project hidden): the list, the project
 * and its steps, with everything a non-elevated reader is not told still left
 * out. Only a board seat needs this: anyone else requirePaperWizard passes is
 * elevated already. Ends with the seat.
 */
export async function readsOwnProject(
  event: H3Event,
  organizationId: string,
  createdBy: unknown,
  userId: string
): Promise<boolean> {
  const maker = typeof createdBy === "string" ? createdBy : (createdBy as { id?: string } | null | undefined)?.id;
  if (!maker || maker !== userId) return false;
  return !!(await getBoardSeatActor(event, organizationId));
}

/** Budget fields stripped from non-elevated (member) responses. */
export const PROJECT_BUDGET_FIELDS = ["budget_amount", "actual_spend"] as const;
export const EVENT_BUDGET_FIELDS = ["cost_amount"] as const;

export function stripBudgetFields<T extends Record<string, any>>(row: T, keys: readonly string[]): T {
  const copy: Record<string, any> = { ...row };
  for (const k of keys) delete copy[k];
  return copy as T;
}

/**
 * Look up a project's org + team for write checks on nested routes. Throws
 * 404 when missing.
 */
export async function getProjectMeta(projectId: string): Promise<{ id: string; organization: string; team: string | null; member_visible: boolean; created_by: string | null }> {
  const directus = getTypedDirectus();
  const rows = await directus.request(
    readItems("hoa_projects", {
      filter: { id: { _eq: projectId } },
      fields: ["id", "organization", "team", "member_visible", "user_created"],
      limit: 1,
    })
  );
  const p = rows?.[0] as any;
  if (!p) throw createError({ statusCode: 404, message: "Project not found" });
  return {
    id: p.id,
    organization: typeof p.organization === "string" ? p.organization : p.organization?.id,
    team: typeof p.team === "string" ? p.team : p.team?.id ?? null,
    member_visible: !!p.member_visible,
    created_by: typeof p.user_created === "string" ? p.user_created : p.user_created?.id ?? null,
  };
}

/** Whoever works projects may read and post this project's internal notes; 404 for another community's. */
export async function requireProjectNotes(event: H3Event, organizationId: string, projectId: string): Promise<void> {
  const meta = await getProjectMeta(projectId);
  if (meta.organization !== organizationId) throw createError({ statusCode: 404, message: "Project not found" });
  const access = await getProjectAccess(event, organizationId);
  if (!access.canWriteAll) throw createError({ statusCode: 403, message: "Not authorized" });
}

export interface EventMeta {
  id: string;
  organization: string;
  title: string | null;
  projectId: string | null;
  projectTitle: string | null;
  projectTeam: string | null;
  approval: string | null;
}

/**
 * Look up an event's org + owning project (id, title, team) for write checks
 * and notifications on the approval/spawn routes. Throws 404 when missing.
 */
export async function getEventMeta(eventId: string): Promise<EventMeta> {
  const directus = getTypedDirectus();
  const rows = await directus.request(
    readItems("hoa_project_events", {
      filter: { id: { _eq: eventId } },
      fields: ["id", "organization", "title", "approval", { project: ["id", "title", "team", "member_visible"] }],
      limit: 1,
    })
  );
  const ev = rows?.[0] as any;
  if (!ev) throw createError({ statusCode: 404, message: "Event not found" });
  const project = ev.project && typeof ev.project === "object" ? ev.project : null;
  return {
    id: ev.id,
    organization: typeof ev.organization === "string" ? ev.organization : ev.organization?.id,
    title: ev.title ?? null,
    projectId: project ? project.id : typeof ev.project === "string" ? ev.project : null,
    projectTitle: project?.title ?? null,
    projectTeam: project ? (typeof project.team === "string" ? project.team : project.team?.id ?? null) : null,
    approval: ev.approval ?? null,
  };
}

/** Unguessable token for a public approval link (URL-safe, ~32 chars). */
export function generateApprovalToken(): string {
  return randomBytes(24).toString("base64url");
}
