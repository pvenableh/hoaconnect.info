/**
 * Creating a project: the one code path `POST /api/org/projects` and
 * `POST /api/org/ideas/:id/project` share. The caller has already decided who
 * may (getProjectAccess: `canWriteAll`, or a team lead for their own team);
 * this confirms every link in the input belongs to THIS community and writes
 * the row with the app's token, authored as `userId` (create-as.ts).
 *
 * Every link is checked before it is written (see task-links.ts): GET
 * /api/org/projects/:id expands the team, the parent project and phase, and
 * each assignee's name and email, so an unchecked id is a read of another
 * community's rows, not a dangling pointer.
 */
import { createAs } from "./create-as";
import { requirePhaseParent } from "./project-phases";

export interface ProjectInput {
  readonly title: string;
  readonly status?: unknown;
  readonly description?: unknown;
  readonly team?: string | null;
  readonly parent_project?: unknown;
  readonly parent_event?: unknown;
  readonly start_date?: unknown;
  readonly due_date?: unknown;
  readonly color?: unknown;
  readonly icon?: unknown;
  readonly member_visible?: unknown;
  readonly budget_amount?: unknown;
  readonly actual_spend?: unknown;
  readonly assigned_to?: unknown;
}

/** `extra` is the caller's own columns, never anything from a request body. */
export async function createProject<T = any>(orgId: string, input: ProjectInput, userId: string | null, extra: Record<string, unknown> = {}): Promise<T> {
  const team = input.team ? String(input.team) : null;
  if (team) await requireInOrg("hoa_teams", team, orgId, "Team not found");
  if (input.parent_project) await requirePhaseParent(orgId, String(input.parent_project), null);
  if (input.parent_event) {
    await requireInOrg("hoa_project_events", String(input.parent_event), orgId, "Milestone not found");
  }
  const assigned = Array.isArray(input.assigned_to) ? (input.assigned_to as string[]) : null;
  if (assigned) await requireOrgMembers(orgId, assigned);

  return createAs<T>(
    "hoa_projects",
    {
      status: input.status || "planning",
      title: input.title,
      description: input.description || null,
      organization: orgId,
      team,
      parent_project: input.parent_project || null,
      parent_event: input.parent_event || null,
      start_date: input.start_date || null,
      due_date: input.due_date || null,
      color: input.color || null,
      icon: input.icon || null,
      member_visible: !!input.member_visible,
      budget_amount: input.budget_amount ?? null,
      actual_spend: input.actual_spend ?? null,
      ...extra,
      ...(assigned && assigned.length ? { assigned_to: assigned.map((u: string) => ({ directus_users_id: u })) } : {}),
    },
    userId
  );
}
