/**
 * The paper wizard's one write (docs/plan-contract-to-project.md §6.3): the
 * vendor, the paper, the project (new, a phase, or one that exists), the
 * vendor's link to it, and the dated steps.
 *
 *   - Who: requirePaperWizard. The vendor and paper are written with the app's
 *     token, authored as the caller, without the vendor page's admin gate.
 *   - Every id in the body is confirmed to be this community's before anything
 *     is written.
 *   - The wizard's id is kept on the paper (`vendor_records.import_key`), so a
 *     second press answers with the project the first one made.
 *   - A failure removes only what this call made, newest first.
 *   - Nothing is sent to anyone.
 */
import type { H3Event } from "h3";
import { createItem, deleteItem, deleteItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { batchWithAccessSnapshot } from "#core/server/utils/access-snapshot";
import { bankRefId } from "#core/server/utils/bank";
import { createAs, createManyAs } from "#core/server/utils/create-as";
import { liveFieldsOf, readItemsBatch } from "#core/server/utils/directus-graphql";
import type { UploadPart } from "#core/server/utils/private-uploads";
import { requirePaperWizard, type PaperWizardAccess } from "#core/server/utils/project-access";
import { createProject } from "#core/server/utils/project-create";
import { requirePhaseParent } from "#core/server/utils/project-phases";
import { requireStepReaders } from "#core/server/utils/step-people";
import { requireInOrg, requireOrgMembers } from "#core/server/utils/task-links";
import { dropRecord, vendorHistoryReady, writeRecord } from "#core/server/utils/vendor-history";
import { readDirectory } from "#core/server/utils/vendors";
import { nameKey } from "#core/shared/bank/payment-names";
import { staffStep } from "#core/shared/projects/phases";
import { REFERENCE } from "#core/shared/vendors/history";

export const MAX_PAPER_STEPS = 60;

const STEP_FIELDS = ["record", "remind", "remind_to", "kind_hint"];
/** What each kind of step is on the project's timeline. */
const STEP_TYPES = { start: "other", payment: "payment", milestone: "milestone", finish: "milestone", warranty: "other", notice: "other" } as const;

const id = z.string().trim().min(1).max(64);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Check the dates.").refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "Check the dates.");
const optionalDay = day.nullish();
const money = z.number().min(0, "Check the amounts.").max(999_999_999, "Check the amounts.").nullish();
const short = (max: number) => z.string().trim().max(max).nullish();
const title = z.string().trim().min(1, "Give it a name.").max(160);

const newProject = {
  title,
  budget: money,
  memberVisible: z.boolean().default(false),
  team: id.nullish(),
  assignedTo: z.array(id).max(20).nullish(),
  startDate: optionalDay,
  dueDate: optionalDay,
};

export const paperPlanBody = z.object({
  /** Made once by the wizard; the same on every press of Create Project. */
  wizardId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  vendor: z.union([
    z.object({ id }),
    z.object({ name: z.string().trim().min(1, "Say who it is from.").max(120), contact: short(120), email: short(200), phone: short(60) }),
  ]),
  /** `PaperPlan.record` (core/shared/projects/from-paper.ts); saveRecord's own checks apply. */
  record: z.object({
    kind: z.enum(["proposal", "contract"]),
    title,
    amount: money,
    amountPer: z.enum(["once", "month", "quarter", "year"]).default("once"),
    datedOn: optionalDay,
    startsOn: optionalDay,
    endsOn: optionalDay,
    summary: short(4000),
    renewal: z.enum(["unknown", "ends", "renews"]).default("unknown"),
    renewsMonths: z.number().int().min(0).max(9999).nullish(),
    noticeByDays: z.number().int().min(0).max(9999).nullish(),
    noticeFromDays: z.number().int().min(0).max(9999).nullish(),
  }),
  project: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("new"), ...newProject }),
    z.object({ mode: z.literal("phase"), parentId: id, ...newProject }),
    // Only the paper joins it. Its budget changes only when `updateBudget` is ticked.
    z.object({ mode: z.literal("paper"), projectId: id, updateBudget: z.boolean().default(false), budget: money }),
  ]),
  steps: z
    .array(
      z.object({
        kind: z.enum(["start", "payment", "milestone", "finish", "warranty", "notice"]),
        title,
        date: optionalDay,
        amount: money,
        remind: z.boolean().default(false),
        remindTo: id.nullish(),
      }),
    )
    .max(MAX_PAPER_STEPS, `Keep it to ${MAX_PAPER_STEPS} dates or fewer.`)
    .default([]),
});
export type PaperPlanBody = z.input<typeof paperPlanBody>;
type Plan = z.output<typeof paperPlanBody>;

export interface FromPaperResult {
  projectId: string;
  /** True when this wizard's project had been made already, and nothing changed. */
  already: boolean;
  made: { vendors: number; papers: number; projects: number; steps: number };
}
const NOTHING = { vendors: 0, papers: 0, projects: 0, steps: 0 };

const refuse = (statusCode: number, reason: string, message: string): never => {
  throw createError({ statusCode, message, data: { reason } });
};
const request = <T = any>(op: unknown): Promise<T> => getTypedDirectus().request(op as never) as Promise<T>;

/** Presses being worked on now: a second one waits for the first and answers as it did. */
const inFlight = new Map<string, Promise<FromPaperResult>>();

interface Target {
  access: PaperWizardAccess;
  /** The project being added to (`paper`), or the phase's parent; null for a new one. */
  project: { id: string; team: string | null; budget_amount: unknown; shown: boolean; maker: string | null } | null;
}

/** The gate, with the project it turns on read in the same request as the caller's standing. */
async function requireTarget(event: H3Event, orgId: string, plan: Plan): Promise<Target> {
  const named = plan.project.mode === "paper" ? plan.project.projectId : plan.project.mode === "phase" ? plan.project.parentId : null;
  if (!named) return { access: await requirePaperWizard(event, orgId), project: null };
  const { target } = await batchWithAccessSnapshot(event, orgId, {
    target: { collection: "hoa_projects", fields: ["id", "team", "budget_amount", "member_visible", "user_created"], filter: { id: { _eq: named }, organization: { _eq: orgId } }, limit: 1 },
  });
  const row = target?.[0];
  if (!row) {
    // Refused first, so only someone who may use the wizard learns there is no such project.
    await requirePaperWizard(event, orgId);
    return refuse(404, "no_project", "That project is not in this community.");
  }
  const project = { id: String(row.id), team: bankRefId(row.team), budget_amount: row.budget_amount, shown: row.member_visible === true, maker: bankRefId(row.user_created) };
  return { access: await requirePaperWizard(event, orgId, { team: project.team }), project };
}

/** The team a project being made goes on. A lead's is one they lead (as POST /api/org/projects has it). */
function teamFor(plan: Plan, { access, project }: Target): string | null {
  if (plan.project.mode === "paper") return null;
  const asked = plan.project.team ?? null;
  if (access.anyProject) return asked;
  const team = asked ?? project?.team ?? access.leadTeamIds[0]!;
  if (!access.leadTeamIds.includes(team)) refuse(403, "not_your_team", "Choose a team you lead.");
  return team;
}

export async function createProjectFromPaper(event: H3Event, orgId: string, input: unknown, file: UploadPart | undefined): Promise<FromPaperResult> {
  const parsed = paperPlanBody.safeParse(input);
  if (!parsed.success) refuse(400, "bad_plan", parsed.error!.issues[0]?.message ?? "Check what was entered.");
  const plan = parsed.data!;

  const target = await requireTarget(event, orgId, plan);
  await requireModule(event, orgId, "vendors");
  if (!vendorHistoryReady() || liveFieldsOf("hoa_project_events", STEP_FIELDS).length < STEP_FIELDS.length) {
    refuse(409, "not_ready", "Adding a contract or proposal is not switched on yet.");
  }

  const key = `${orgId}:${target.access.userId}:${plan.wizardId}`;
  const running = inFlight.get(key);
  if (running) return { projectId: (await running).projectId, already: true, made: { ...NOTHING } };
  const run = write(orgId, plan, target, file);
  inFlight.set(key, run);
  try {
    return await run;
  } finally {
    inFlight.delete(key);
  }
}

async function write(orgId: string, plan: Plan, target: Target, file: UploadPart | undefined): Promise<FromPaperResult> {
  const { userId } = target.access;
  const importKey = `wizard:${plan.wizardId}`;

  const { earlier } = (await readItemsBatch({
    earlier: { collection: "vendor_records", fields: ["id", "project", "user_created"], filter: { organization: { _eq: orgId }, import_key: { _eq: importKey } }, limit: 1 },
  })) as Record<string, any[]>;
  const before = earlier?.[0];
  if (before) {
    const project = bankRefId(before.project);
    if (project && bankRefId(before.user_created) === userId) return { projectId: project, already: true, made: { ...NOTHING } };
    refuse(409, "half_made", "This paper was saved before and its project was not finished. An administrator can find it on the vendor's page.");
  }

  // Every id the body names, before anything is written.
  const team = teamFor(plan, target);
  if (plan.project.mode === "phase") await requirePhaseParent(orgId, plan.project.parentId, null, { canWriteAll: target.access.anyProject, leadTeamIds: target.access.leadTeamIds });
  if (team) await requireInOrg("hoa_teams", team, orgId, "Team not found");
  const inCharge = plan.project.mode === "paper" ? [] : (plan.project.assignedTo ?? []);
  if (inCharge.length) await requireOrgMembers(orgId, inCharge);
  // Whoever is told of a date can open it.
  await requireStepReaders(
    orgId,
    plan.steps.flatMap((s) => (s.remindTo ? [{ id: s.remindTo, staffStep: staffStep({ kind_hint: s.kind }) }] : [])),
    plan.project.mode === "paper" ? target.project! : { shown: plan.project.memberVisible === true, maker: userId },
  );
  // Chosen from the directory, or typed (without strict, TypeScript cannot tell the two apart by itself).
  const chosen = plan.vendor as { id?: string };
  const typed = plan.vendor as { name: string; contact?: string | null; email?: string | null; phone?: string | null };
  const known = chosen.id
    ? await requireInOrg("hoa_vendors", chosen.id, orgId, "That vendor is not in this community.", ["id", "organization", "status"])
    : await sameVendor(orgId, typed.name);

  /** How to take back each write, in the order it was made. */
  const undo: Array<{ what: string; run: () => Promise<unknown> }> = [];
  const made = { ...NOTHING };
  try {
    let vendor: { id: string; status: string | null };
    if (known) {
      vendor = { id: String(known.id), status: known.status ?? null };
      // writeRecord moves a vendor never hired to hired when a contract went ahead.
      if (vendor.status === REFERENCE && plan.record.kind === "contract") {
        undo.push({ what: "the vendor's standing", run: () => request(updateItem("hoa_vendors" as never, vendor.id as never, { status: REFERENCE } as never)) });
      }
    } else {
      const row = await createAs<any>(
        "hoa_vendors",
        { organization: orgId, company: typed.name, name: typed.contact || null, email: typed.email || null, phone: typed.phone || null, category: "other", status: REFERENCE, show_to_members: false },
        userId,
        { query: { fields: ["id"] } },
      );
      vendor = { id: String(row.id), status: REFERENCE };
      undo.push({ what: "the new vendor", run: () => request(deleteItem("hoa_vendors" as never, vendor.id as never)) });
      made.vendors = 1;
    }

    const r = plan.record;
    const paper = await writeRecord(
      userId,
      orgId,
      vendor,
      { ...r, amount: r.amount ?? "", outcome: r.kind === "contract" ? "accepted" : "open" },
      file,
      { importKey, made: (recordId) => undo.push({ what: "the paper", run: () => dropRecord(orgId, vendor.id, recordId) }) },
    );
    made.papers = 1;

    let projectId: string;
    const p = plan.project;
    if (p.mode === "paper") {
      projectId = target.project!.id;
    } else {
      const project = await createProject<{ id: string }>(
        orgId,
        {
          title: p.title,
          status: r.kind === "contract" ? "active" : "planning",
          team,
          parent_project: p.mode === "phase" ? p.parentId : null,
          start_date: p.startDate,
          due_date: p.dueDate,
          member_visible: p.memberVisible,
          budget_amount: p.budget,
          assigned_to: p.assignedTo,
        },
        userId,
        // Nothing told yet: shown to residents later, it is still news (core/shared/projects/updates.ts).
        liveFieldsOf("hoa_projects", ["update_asked"]).length ? { update_asked: { seen: [], dates: {} } } : {},
      );
      projectId = String(project.id);
      undo.push({ what: "the project", run: () => request(deleteItem("hoa_projects" as never, projectId as never)) });
      made.projects = 1;
    }

    const { links } = (await readItemsBatch({
      links: { collection: "hoa_projects_vendors", fields: ["id"], filter: { hoa_projects_id: { _eq: projectId }, hoa_vendors_id: { _eq: vendor.id } }, limit: 1 },
    })) as Record<string, any[]>;
    if (!links?.length) {
      const link = await request<{ id: string | number }>(createItem("hoa_projects_vendors" as never, { hoa_projects_id: projectId, hoa_vendors_id: vendor.id } as never));
      undo.push({ what: "the vendor's link to the project", run: () => request(deleteItem("hoa_projects_vendors" as never, link.id as never)) });
    }

    if (plan.steps.length) {
      const steps = await createManyAs<{ id: string }>(
        "hoa_project_events",
        plan.steps.map((s, i) => ({
          project: projectId,
          organization: orgId,
          status: "scheduled",
          title: s.title,
          type: STEP_TYPES[s.kind],
          is_milestone: s.kind === "milestone" || s.kind === "finish",
          event_date: s.date ?? null,
          cost_amount: s.amount ?? null,
          approval: "none_needed",
          sort: i + 1,
          record: paper.id,
          kind_hint: s.kind,
          // A date is what a reminder is about.
          remind: s.remind && !!s.date,
          remind_to: s.remindTo ?? null,
        })),
        userId,
        { query: { fields: ["id"] } },
      );
      undo.push({ what: "the dates", run: () => request(deleteItems("hoa_project_events" as never, steps.map((s) => s.id) as never)) });
      made.steps = steps.length;
    }

    if (p.mode === "paper" && p.updateBudget) {
      const was = target.project!.budget_amount ?? null;
      await request(updateItem("hoa_projects" as never, projectId as never, { budget_amount: p.budget ?? null } as never));
      undo.push({ what: "the project's budget", run: () => request(updateItem("hoa_projects" as never, projectId as never, { budget_amount: was } as never)) });
    }

    // Last: a paper with a project is how a second press knows the first one finished.
    await request(updateItem("vendor_records" as never, paper.id as never, { project: projectId, user_updated: userId } as never));
    return { projectId, already: false, made };
  } catch (e) {
    return takeBack(e, undo);
  }
}

/** The vendor this name already is, by the vendor field's match rule (POST /api/org/vendors). */
async function sameVendor(orgId: string, name: string): Promise<{ id: string; status?: string | null } | null> {
  const wanted = nameKey(name);
  if (!wanted) refuse(400, "name_required", "Say who it is from.");
  const { vendors, names } = await readDirectory(orgId);
  return (
    vendors.find(
      (v) => v.status !== "archived" && (nameKey(v.company) === wanted || nameKey(v.name) === wanted || names.some((n) => n.vendor === v.id && !n.end_date && nameKey(n.name) === wanted)),
    ) ?? null
  );
}

/** Remove what this call made, newest first, and say what happened. Always throws. */
async function takeBack(cause: any, undo: ReadonlyArray<{ what: string; run: () => Promise<unknown> }>): Promise<never> {
  console.error("[project-from-paper] not created:", cause?.errors?.[0]?.message ?? cause?.message ?? cause);
  const left: string[] = [];
  for (const step of [...undo].reverse()) {
    try {
      await step.run();
    } catch (e: any) {
      console.error(`[project-from-paper] could not remove ${step.what}:`, e?.errors?.[0]?.message ?? e?.message ?? e);
      left.push(step.what);
    }
  }
  // A refusal with its own plain words keeps them; anything else is not the person's to read.
  const refused = Number(cause?.statusCode) >= 400 && Number(cause?.statusCode) < 500;
  const why = refused && cause.message ? cause.message : "Something went wrong and the project was not created.";
  const after = left.length ? `These were saved and could not be removed: ${left.join(", ")}.` : "Nothing was saved.";
  throw createError({
    statusCode: refused ? cause.statusCode : 500,
    message: `${why} ${after}`,
    data: { ...(refused ? cause.data : {}), reason: refused ? (cause.data?.reason ?? "refused") : "not_created", left },
  });
}
