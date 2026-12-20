import { readItems } from "@directus/sdk";
import { batchWithAccessSnapshot } from "#core/server/utils/access-snapshot";
import { linkedIdeasSpec } from "#core/server/utils/idea-reads";
import { linkedIdeaOut } from "#core/shared/ideas/loop";
import { trackApprovalsSpec, trackDecisionIn, trackDecisionSpecs, TRACK_IDEA_FIELDS } from "#core/server/utils/track-reads";
import { approvalFor, trackFacts } from "#core/shared/track/facts";
import { refId } from "#core/shared/ideas/records";
import { meetingViewerOf } from "#core/server/utils/meeting-audience";

/**
 * Fetch one project with its events, tasks, attached requests, sub-projects,
 * vendors, and assignees. Members only see member_visible projects (budget
 * stripped); elevated callers see everything.
 *
 * `idea` is the idea it was started from or linked to, `{ id, title }`
 * (docs/spec-ideas.md: "From an idea"): a hidden idea only for whoever runs
 * ideas and its author; else null. The project, that idea and the caller's
 * standing are one request (access-snapshot.ts); if that batch fails, the
 * project is read as before and the idea on its own.
 */
const PROJECT_FIELDS = [
  "id", "status", "title", "description",
  { team: ["id", "name", "color", "icon"] },
  { parent_project: ["id", "title"] },
  { parent_event: ["id", "title"] },
  // The decision it came from (docs/spec-decision-track.md): the page links it and states the board's approval.
  { decision: ["id", "title"] },
  "start_date", "due_date", "completion_date", "color", "icon", "member_visible",
  "budget_amount", "actual_spend", "sort", "date_created", "date_updated",
  { assigned_to: [{ directus_users_id: ["id", "first_name", "last_name", "avatar", "email"] }] },
  { vendors: ["id", "role", { hoa_vendors_id: ["id", "name", "category"] }] },
  { files: ["id", { directus_files_id: ["id", "filename_download", "type", "filesize"] }] },
  { children: ["id", "title", "status", "due_date"] },
  { requests: ["id", "title", "type", "status"] },
  {
    events: [
      "id", "status", "title", "type", "event_date", "duration_days",
      "end_date", "is_milestone", "approval", "sort",
      { assigned_to: ["id", "first_name", "last_name"] },
      { depends_on: ["id", "title"] },
    ],
  },
  {
    tasks: [
      "id", "status", "title", "priority", "schedule", "due_date",
      "parent_task", "sort",
      { assigned_to: [{ directus_users_id: ["id", "first_name", "last_name", "avatar"] }] },
    ],
  },
] as const;

/** The nested REST field list as the dotted paths a batch spec takes. */
function dottedFields(fields: readonly unknown[], prefix = ""): string[] {
  const out: string[] = [];
  for (const f of fields) {
    if (typeof f === "string") out.push(prefix + f);
    else if (f && typeof f === "object") {
      for (const [k, sub] of Object.entries(f as Record<string, unknown[]>)) out.push(...dottedFields(sub, `${prefix}${k}.`));
    }
  }
  return out;
}

/**
 * What this caller may know of the project's track (core/shared/track/facts.ts).
 * The idea and approvals came with the project; a decision behind them is one
 * more request, with the role context its audience is judged by.
 */
async function trackOfProject(event: any, orgId: string, project: any, ideaRows: any[], approvals: any[], userId: string | null, runs: boolean) {
  const idea = ideaRows.find((r) => String(r?.id) === project.idea?.id) ?? ideaRows[0];
  const pollId = refId(project.decision) ?? refId(approvalFor(approvals)?.decision) ?? refId(idea?.decision);
  let decision = null;
  let seesHidden = runs;
  let meetings = null;
  // The role context comes with the decision's read; with no decision, it is read only to judge a meeting's audience.
  const named = approvals.some((a) => a?.meeting && typeof a.meeting === "object");
  if (pollId || named) {
    const { context, rows } = await getRoleContextWith<string>(event, orgId, pollId ? trackDecisionSpecs(orgId, pollId) : {});
    if (pollId) {
      decision = trackDecisionIn(rows, context, userId);
      seesHidden = context.hats.admin || context.hats.board || context.areas.feedback?.canWork === true;
    }
    meetings = meetingViewerOf(context);
  }
  // The caller is already allowed this project, so it is theirs to be told about.
  return trackFacts({ idea, decision, approvals, project }, { runs: seesHidden, userId, seesProjects: true, meetings });
}

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const query = getQuery(event);
  const orgId = String(query.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const one = { filter: { id: { _eq: id }, organization: { _eq: orgId } }, limit: 1 };
  const batched = await batchWithAccessSnapshot(event, orgId, {
    pr_one: { collection: "hoa_projects", ...one, fields: dottedFields(PROJECT_FIELDS) },
    pr_idea: { ...linkedIdeasSpec(orgId, "project", id), fields: [...TRACK_IDEA_FIELDS] },
    pr_approvals: trackApprovalsSpec(orgId, { project: { _eq: id } }, { idea: { project: { _eq: id } } }),
  }).catch(() => null);

  const access = await getProjectAccess(event, orgId);
  const directus = getTypedDirectus();

  let project: Record<string, any> | undefined;
  let ideaRows: any[] = [];
  if (batched) {
    project = batched.pr_one?.[0];
    ideaRows = batched.pr_idea ?? [];
  } else {
    // The batch failed (an id that is not a UUID makes Directus refuse it): read as before.
    const rows = await directus.request(readItems("hoa_projects", { ...one, fields: PROJECT_FIELDS as any }));
    project = (rows || [])[0] as Record<string, any> | undefined;
    if (project) ideaRows = (await readItemsBatch({ pr_idea: linkedIdeasSpec(orgId, "project", id) }).catch(() => ({ pr_idea: [] as any[] }))).pr_idea ?? [];
  }
  if (!project) throw createError({ statusCode: 404, message: "Project not found" });
  if (!access.elevated && !project.member_visible) throw createError({ statusCode: 403, message: "Not authorized" });

  // Whoever runs ideas sees a hidden one: asked only when one is hidden, and
  // answered from the cached standing (getPollAccess: admin, board, feedback).
  const hidden = ideaRows.some((r) => r?.is_hidden === true);
  const runs = hidden ? (await getPollAccess(event, orgId)).canManage : false;
  project.idea = linkedIdeaOut(ideaRows, { runs, userId: access.userId || null });
  project.track = batched
    ? await trackOfProject(event, orgId, project, ideaRows, batched.pr_approvals ?? [], access.userId || null, runs).catch((e: any) => {
        console.warn("[projects] track not read:", e?.message ?? String(e));
        return null;
      })
    : null;

  // Its files are the project team's (project-files.ts): a resident is not told their names either.
  if (!access.elevated) return stripBudgetFields(project, [...PROJECT_BUDGET_FIELDS, "files"]);

  // Budget rollup: Σ of expenses tagged to this project (elevated/board only).
  try {
    const expenses = await directus.request(
      readItems("payment_expenses", {
        filter: { project: { _eq: id }, organization: { _eq: orgId } },
        fields: ["amount"],
        limit: 1000,
      })
    );
    project.expense_total = (expenses || []).reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0);
  } catch {
    project.expense_total = null;
  }

  return project;
});
