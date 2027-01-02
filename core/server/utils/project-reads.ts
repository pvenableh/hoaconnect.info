/**
 * The list reads behind GET /api/org/projects, /api/org/projects-timeline and
 * /api/org/tasks, made in the same request as the caller's access snapshot.
 *
 * Each route asked getProjectAccess first (the snapshot's memberships, then
 * its teams, restrictions and area grants for the helper check, then the
 * caller's team rows) and read its list after: four Directus requests, and
 * Directus serves them one after another (~40ms of CPU each). Which rows the
 * caller may see depends on that answer (elevated callers see every project;
 * members only `member_visible` ones), so the batch reads both lists and the
 * route keeps the one the answer allows. A caller refused afterwards gets the
 * refusal and none of these rows.
 *
 * If the batch fails (an id that is not a UUID makes Directus refuse the
 * read, say), `projectRowsWithAccess` returns null and the route reads as it
 * did, so its errors are the ones it always gave.
 */
import type { H3Event } from "h3";
import { getProjectAccess, readsOwnProject, type ProjectAccess } from "./project-access";
import { batchWithAccessSnapshot } from "./access-snapshot";
import { liveFieldsOf, type ReadSpec } from "./directus-graphql";
import { residentRows, staffStep } from "#core/shared/projects/phases";

type Query = Record<string, unknown>;

/** `kind_hint` once `pnpm add:contract-to-project` has run: what says a step is not for residents (staffStep). Typed as a field the generated types have until then. */
export const stepKindField = () => liveFieldsOf("hoa_project_events", ["kind_hint"]) as "title"[];
const stepKindPaths = (...at: string[]) => at.flatMap((a) => stepKindField().map((f) => `${a}.${f}`));

/** The fields /api/org/projects reads, as dotted paths. */
export const PROJECT_LIST_FIELDS = [
  "id", "status", "title", "description",
  "team.id", "team.name", "team.color",
  "parent_project.id", "parent_project.title", "parent_project.member_visible",
  "parent_event.id", "parent_event.title", "parent_event.project.id", "parent_event.project.member_visible",
  "start_date", "due_date", "completion_date", "color", "icon", "member_visible",
  "budget_amount", "actual_spend", "sort", "date_created", "date_updated", "user_created",
  "assigned_to.directus_users_id.id", "assigned_to.directus_users_id.first_name",
  "assigned_to.directus_users_id.last_name", "assigned_to.directus_users_id.avatar",
  "events.id", "events.status", "events.is_milestone", "events.event_date",
  "children.id", "children.title", "children.status", "children.member_visible",
  "requests.id",
  "tasks.id", "tasks.status",
] as const;

/**
 * GET /api/org/projects: every matching project, and the ones a non-elevated
 * reader may be shown: member-visible, and with `userId` those they made
 * (`ownListRows` says which of those they still may see).
 */
export function projectListSpecs(orgId: string, query: Query, userId?: string): { pr_all: ReadSpec; pr_visible: ReadSpec } {
  const filter: Record<string, unknown> = { organization: { _eq: orgId } };
  if (query.status) filter.status = { _eq: String(query.status) };
  if (query.team) filter.team = { _eq: String(query.team) };
  if (query.parent && query.parent !== "none") filter.parent_project = { _eq: String(query.parent) };
  const spec = (f: Record<string, unknown>, more: string[] = []): ReadSpec => ({
    collection: "hoa_projects",
    filter: f,
    fields: [...PROJECT_LIST_FIELDS, ...more],
    sort: ["sort", "-date_updated"],
    limit: 200,
  });
  // A shown phase of a hidden project is listed for residents on its own, so theirs reads every level (residentRows).
  return { pr_all: spec(query.parent === "none" ? { ...filter, parent_project: { _null: true } } : filter), pr_visible: spec({ ...filter, ...(userId ? { _or: [{ member_visible: { _eq: true } }, { user_created: { _eq: userId } }] } : { member_visible: { _eq: true } }) }, stepKindPaths("events", "parent_event")) };
}

/**
 * A non-elevated reader's rows out of `pr_visible`: the member-visible ones,
 * and the hidden ones they made while they hold a board seat (readsOwnProject).
 */
export async function ownListRows(event: H3Event, orgId: string, rows: readonly Record<string, any>[], userId: string): Promise<Record<string, any>[]> {
  const out: Record<string, any>[] = [];
  for (const r of rows) {
    if (r.member_visible === true || (await readsOwnProject(event, orgId, r.user_created, userId))) out.push(r);
  }
  return out;
}

/**
 * What a non-elevated reader is sent of these projects (residentRows): without
 * the steps that are the staff's, unless they made the project and still hold
 * their board seat. `user_created` is read for that and taken off.
 */
export async function residentProjects(event: H3Event, orgId: string, rows: readonly Record<string, any>[], userId: string, parent?: unknown): Promise<Record<string, any>[]> {
  const made = new Set<unknown>();
  for (const r of rows) if (await readsOwnProject(event, orgId, r.user_created, userId)) made.add(r.id);
  return residentRows(rows, parent, (r) => made.has(r.id)).map(({ user_created: _maker, ...r }) => r);
}

/** The fields /api/org/projects-timeline reads, as dotted paths. */
export const PROJECT_TIMELINE_FIELDS = [
  "id", "status", "title", "color", "icon",
  "start_date", "due_date", "completion_date", "member_visible",
  "team.id", "team.name", "team.color",
  "parent_project.id", "parent_project.title", "parent_project.member_visible",
  "parent_event.id", "parent_event.title", "parent_event.project.id", "parent_event.project.member_visible",
  "events.id", "events.status", "events.title", "events.type", "events.event_date", "events.end_date",
  "events.duration_days", "events.is_milestone", "events.approval", "events.sort",
] as const;

/** GET /api/org/projects-timeline: every project, and the member-visible ones. */
export function projectTimelineSpecs(orgId: string): { pr_all: ReadSpec; pr_visible: ReadSpec } {
  const spec = (f: Record<string, unknown>, more: string[] = []): ReadSpec => ({
    collection: "hoa_projects",
    filter: f,
    fields: [...PROJECT_TIMELINE_FIELDS, ...more],
    sort: ["sort", "start_date"],
    limit: 300,
  });
  return {
    pr_all: spec({ organization: { _eq: orgId } }),
    pr_visible: spec({ organization: { _eq: orgId }, member_visible: { _eq: true } }, ["user_created", ...stepKindPaths("events", "parent_event")]),
  };
}

/** The fields /api/org/tasks reads, as dotted paths. */
export const TASK_LIST_FIELDS = [
  "id", "status", "title", "description", "priority", "schedule",
  "due_date", "date_completed", "parent_task", "category", "sort",
  "project.id", "project.title",
  "project_event.id", "project_event.title",
  "request.id", "request.title",
  "subtasks.id", "subtasks.status", "subtasks.title", "subtasks.priority", "subtasks.sort",
  "assigned_to.directus_users_id.id", "assigned_to.directus_users_id.first_name",
  "assigned_to.directus_users_id.last_name", "assigned_to.directus_users_id.avatar",
] as const;

/** A task as a non-elevated caller reads it: the step it is on is not named when that step is the staff's. */
export const residentTask = <T extends Record<string, any>>(t: T): T => {
  const on = t.project_event;
  if (!on || typeof on !== "object") return t;
  const { kind_hint: _kind, ...step } = on;
  return { ...t, project_event: staffStep(on) ? null : step };
};

/**
 * GET /api/org/tasks: the elevated caller's read (`tk_all`), and, when a
 * member would be scoped to one project, that read limited to a
 * member-visible project (`tk_visible`). A member asking for their own tasks
 * reads what an elevated caller reads; any other member query is refused.
 */
export function taskListSpecs(orgId: string, query: Query, userId: string): { tk_all: ReadSpec; tk_visible?: ReadSpec } {
  const filter: Record<string, unknown> = { organization: { _eq: orgId } };
  if (query.project) filter.project = { _eq: String(query.project) };
  if (query.event) filter.project_event = { _eq: String(query.event) };
  if (query.request) filter.request = { _eq: String(query.request) };
  if (query.team) filter.team = { _eq: String(query.team) };
  if (query.schedule) filter.schedule = { _eq: String(query.schedule) };
  if (query.parent === "none") filter.parent_task = { _null: true };
  if (query.assignee === "me") filter.assigned_to = { directus_users_id: { _eq: userId } };
  const spec = (f: Record<string, unknown>): ReadSpec => ({
    collection: "hoa_tasks",
    filter: f,
    fields: [...TASK_LIST_FIELDS, ...stepKindPaths("project_event")],
    sort: ["sort", "-date_created"],
    limit: 300,
  });
  const out: { tk_all: ReadSpec; tk_visible?: ReadSpec } = { tk_all: spec(filter) };
  if (query.assignee !== "me" && query.project) {
    // The route's `{ _eq: id, member_visible: { _eq: true } }`, as a relational filter GraphQL accepts.
    out.tk_visible = spec({ ...filter, project: { id: { _eq: String(query.project) }, member_visible: { _eq: true } } });
  }
  return out;
}

/**
 * The route's rows and the caller's project access, from one request: the
 * specs ride with the access snapshot, and getProjectAccess then answers from
 * it. Null when the batch fails; the route then reads as it did.
 */
export async function projectRowsWithAccess<S extends Record<string, ReadSpec | undefined>>(
  event: H3Event,
  orgId: string,
  specs: S
): Promise<{ access: ProjectAccess; rows: { [K in keyof S]: undefined extends S[K] ? any[] | undefined : any[] } } | null> {
  // A spec left undefined is not read, and its rows are undefined.
  const present = Object.fromEntries(Object.entries(specs).filter(([, s]) => s)) as Record<string, ReadSpec>;
  let rows: Record<string, any[]>;
  try {
    rows = await batchWithAccessSnapshot(event, orgId, present);
  } catch {
    return null;
  }
  return { access: await getProjectAccess(event, orgId), rows: rows as any };
}
