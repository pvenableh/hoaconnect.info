import { readItems } from "@directus/sdk";
import { batchWithAccessSnapshot } from "#core/server/utils/access-snapshot";
import { linkedIdeasSpec } from "#core/server/utils/idea-reads";
import { linkedIdeaOut } from "#core/shared/ideas/loop";
import { trackApprovalsSpec, trackDecisionIn, trackDecisionSpecs, TRACK_IDEA_FIELDS } from "#core/server/utils/track-reads";
import { approvalFor, trackFacts } from "#core/shared/track/facts";
import { refId } from "#core/shared/ideas/records";
import { meetingViewerOf } from "#core/server/utils/meeting-audience";
import { meetingVisibleTo } from "#core/shared/meetings/audience";
import { liveFieldsOf, readItemsBatch } from "#core/server/utils/directus-graphql";
import { stepKindField } from "#core/server/utils/project-reads";
import { stepRemindersReady } from "#core/server/utils/step-links";
import { readPhases } from "#core/server/utils/project-phases";
import { shownLinks } from "#core/shared/projects/phases";
import { paperedRows, paperedRowsSpec, paymentPapersReady, projectPaymentOut, projectPaymentsReady, projectPaymentsSpec, rowVendors, rowVendorsSpec } from "#core/server/utils/project-payments";

/**
 * Fetch one project with its events, tasks, attached requests, phases,
 * vendors, and assignees. Members only see member_visible projects (budget
 * stripped, and nothing that gives away a hidden phase or parent; a board seat
 * also the hidden one they made, the same way). Payment and notice steps are
 * left out for a member without a board seat. Elevated
 * callers see everything, with each phase's steps and payments in `phases`.
 *
 * `idea` is the idea it was started from or linked to, `{ id, title }`
 * (docs/spec-ideas.md: "From an idea"): a hidden idea only for whoever runs
 * ideas and its author; else null. The project, that idea and the caller's
 * standing are one request (access-snapshot.ts); if that batch fails, the
 * project is read as before and the idea on its own.
 */
const projectFields = () => [
  "id", "status", "title", "description",
  { team: ["id", "name", "color", "icon"] },
  { parent_project: ["id", "title", "member_visible"] },
  { parent_event: ["id", "title", ...stepKindField(), { project: ["id", "member_visible"] }] },
  // The decision it came from (docs/spec-decision-track.md): the page links it and states the board's approval.
  { decision: ["id", "title"] },
  "start_date", "due_date", "completion_date", "color", "icon", "member_visible",
  "budget_amount", "actual_spend", "sort", "date_created", "date_updated", "user_created",
  { assigned_to: [{ directus_users_id: ["id", "first_name", "last_name", "avatar", "email"] }] },
  { vendors: ["id", "role", { hoa_vendors_id: ["id", "name", "company", "category", "category_other", "phone", "email", "website"] }] },
  { files: ["id", { directus_files_id: ["id", "filename_download", "type", "filesize"] }] },
  { children: ["id", "title", "status", "start_date", "due_date", "completion_date", "member_visible", "sort"] },
  { requests: ["id", "title", "type", "status"] },
  {
    events: [
      "id", "status", "title", "description", "type", "event_date", "duration_days",
      "cost_amount", "end_date", "is_milestone", "approval", "sort",
      ...stepKindField(),
      { assigned_to: ["id", "first_name", "last_name"] },
      { depends_on: ["id", "title", ...stepKindField()] },
      { files: ["id", { directus_files_id: ["id", "filename_download", "type", "filesize"] }] },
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

/** The meeting a step was decided at (docs/spec-project-story.md), once the field is there. */
const stepMeetingFields = () =>
  liveFieldsOf("hoa_project_events", ["meeting"]).length
    ? ["id", "title", "meeting_date", "is_published", "target_audience"].map((f) => `events.meeting.${f}`)
    : [];

/** What only the project's own people are told of a step. */
const STEP_STAFF_FIELDS = ["cost_amount", "files", "meeting"] as const;

/** Each step's meeting, for a caller who may see that meeting; else null. */
async function showStepMeetings(event: any, orgId: string, steps: any[]) {
  if (!steps.some((s) => s?.meeting)) return;
  const { context } = await getRoleContextWith(event, orgId, {});
  const viewer = meetingViewerOf(context);
  for (const s of steps) {
    const m = s.meeting && typeof s.meeting === "object" ? s.meeting : null;
    s.meeting = m && meetingVisibleTo(m, viewer) ? { id: m.id, title: m.title, meeting_date: m.meeting_date } : null;
  }
}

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
  const batched = await batchWithAccessSnapshot<string>(event, orgId, {
    pr_one: { collection: "hoa_projects", ...one, fields: [...dottedFields(projectFields()), ...stepMeetingFields()] },
    pr_idea: { ...linkedIdeasSpec(orgId, "project", id), fields: [...TRACK_IDEA_FIELDS] },
    pr_approvals: trackApprovalsSpec(orgId, { project: { _eq: id } }, { idea: { project: { _eq: id } } }),
    ...(projectPaymentsReady() ? { pr_payments: projectPaymentsSpec(orgId, id), pr_vendors: rowVendorsSpec(orgId) } : {}),
    ...(paymentPapersReady() ? { pr_papers: paperedRowsSpec(orgId) } : {}),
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
    const rows = await directus.request(readItems("hoa_projects", { ...one, fields: projectFields() as any }));
    project = (rows || [])[0] as Record<string, any> | undefined;
    if (project) ideaRows = (await readItemsBatch({ pr_idea: linkedIdeasSpec(orgId, "project", id) }).catch(() => ({ pr_idea: [] as any[] }))).pr_idea ?? [];
  }
  if (!project) throw createError({ statusCode: 404, message: "Project not found" });
  const made = !access.elevated && (await readsOwnProject(event, orgId, project.user_created, access.userId));
  if (!access.elevated && !project.member_visible && !made) {
    throw createError({ statusCode: 403, message: "Not authorized" });
  }
  delete project.user_created;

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
  if (!access.elevated) {
    project.events = (project.events ?? []).map((e: any) => stripBudgetFields(e, STEP_STAFF_FIELDS));
    // A resident is told who did the work, not how to reach them: the vendor list decides that.
    for (const v of project.vendors ?? []) if (v?.hoa_vendors_id && typeof v.hoa_vendors_id === "object") v.hoa_vendors_id = stripBudgetFields(v.hoa_vendors_id, ["phone", "email", "website", "category_other"]);
    return stripBudgetFields(shownLinks(project, !!(await getBoardSeatActor(event, orgId))), [...PROJECT_BUDGET_FIELDS, "files"]);
  }
  project.payments_ready = projectPaymentsReady();
  project.reminders_ready = stepRemindersReady();
  // Null, not []: the page must not call a cost that was not read zero.
  const papered = paperedRows(batched?.pr_papers);
  const vendorOf = rowVendors(batched?.pr_vendors);
  project.payments = batched ? (batched.pr_payments ?? []).map((p) => projectPaymentOut(p, papered, vendorOf)) : null;
  // Null, not []: the page says so, rather than show the project's own part as the whole.
  const phaseIds = (project.children ?? []).map((c: any) => String(c.id));
  project.phases = phaseIds.length
    ? await readPhases(orgId, phaseIds, papered, vendorOf).catch((e: any) => {
        console.warn("[projects] phases not read:", e?.message ?? String(e));
        return null;
      })
    : [];
  const steps = [project, ...(project.phases ?? [])].flatMap((p: any) => p.events ?? []);
  await showStepMeetings(event, orgId, steps).catch((e: any) => {
    console.warn("[projects] meetings not read:", e?.message ?? String(e));
    for (const s of steps) s.meeting = null;
  });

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
