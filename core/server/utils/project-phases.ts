/**
 * Phases: putting a project inside another, and reading what its phases hold
 * (docs/plan-nested-projects.md; the sums are core/shared/projects/phases.ts).
 */
import { readItems } from "@directus/sdk";
import type { ProjectAccess } from "./project-access";
import { liveFieldsOf, readItemsBatch } from "./directus-graphql";
import { projectPaymentOut, projectPaymentsReady } from "./project-payments";

const idOf = (v: any): string | null => (typeof v === "string" ? v : (v?.id ?? null));

/**
 * `parentId` may hold `selfId` (null for a project being made) as a phase: it
 * is this community's, the caller may edit it, it is not a phase itself, and
 * what goes in has no phases of its own.
 */
export async function requirePhaseParent(orgId: string, parentId: string, selfId: string | null, access?: Pick<ProjectAccess, "canWriteAll" | "leadTeamIds">): Promise<void> {
  const parent = await requireInOrg("hoa_projects", parentId, orgId, "Project not found", ["id", "organization", "team", "parent_project"]);
  const team = idOf(parent.team);
  if (access && !access.canWriteAll && !(team && access.leadTeamIds.includes(team))) {
    throw createError({ statusCode: 403, message: "Not authorized to manage projects" });
  }
  if (parentId === selfId) throw createError({ statusCode: 400, message: "A project can't be a phase of itself." });
  if (idOf(parent.parent_project)) throw createError({ statusCode: 409, message: "That project is a phase already, and a phase can't have phases. Choose the project it belongs to." });
  if (!selfId) return;
  const own = (await getTypedDirectus().request(
    readItems("hoa_projects", { filter: { parent_project: { _eq: selfId } }, fields: ["id"], limit: 1 } as never)
  )) as unknown[];
  if (own?.length) throw createError({ statusCode: 409, message: "This project has phases of its own. Move them out first." });
}

const PHASE_FIELDS = [
  "id", "status", "title", "start_date", "due_date", "completion_date", "member_visible", "budget_amount", "actual_spend", "sort",
  "files.id",
  "vendors.id", "vendors.role", ...["id", "name", "company", "category", "category_other", "phone", "email", "website"].map((f) => `vendors.hoa_vendors_id.${f}`),
  "events.id", "events.status", "events.title", "events.description", "events.type", "events.event_date", "events.end_date", "events.duration_days",
  "events.cost_amount", "events.is_milestone", "events.approval", "events.sort", "events.depends_on.id", "events.depends_on.title",
  "events.files.id", "events.files.directus_files_id.id", "events.files.directus_files_id.filename_download", "events.files.directus_files_id.type", "events.files.directus_files_id.filesize",
];
const MEETING_FIELDS = ["id", "title", "meeting_date", "is_published", "target_audience"].map((f) => `events.meeting.${f}`);

/** Each phase with its steps, payments and expenses, in the order the project keeps them. For the project's own people only. */
export async function readPhases(orgId: string, ids: readonly string[], papered: ReadonlySet<string> | null, vendorOf: ReadonlyMap<string, string | null>): Promise<Record<string, any>[]> {
  const org = { organization: { _eq: orgId } };
  const read = await readItemsBatch<string>({
    phases: {
      collection: "hoa_projects",
      filter: { ...org, id: { _in: ids } },
      fields: [...PHASE_FIELDS, ...(liveFieldsOf("hoa_project_events", ["meeting"]).length ? MEETING_FIELDS : [])],
      sort: ["sort", "start_date", "date_created"],
      limit: -1,
    },
    expenses: { collection: "payment_expenses", filter: { ...org, project: { _in: ids } }, fields: ["project", "amount"], limit: -1 },
    ...(projectPaymentsReady()
      ? { payments: { collection: "project_payments", filter: { ...org, project: { _in: ids } }, fields: ["id", "paid_on", "amount", "label", "step", "row", "project"], sort: ["paid_on", "date_created"], limit: -1 } }
      : {}),
  });
  return (read.phases ?? []).map((p: any) => ({
    ...p,
    payments: (read.payments ?? []).filter((x: any) => idOf(x.project) === p.id).map((x: any) => projectPaymentOut(x, papered, vendorOf)),
    expense_total: (read.expenses ?? []).filter((x: any) => idOf(x.project) === p.id).reduce((n: number, x: any) => n + Math.round((Number(x.amount) || 0) * 100), 0) / 100,
  }));
}
