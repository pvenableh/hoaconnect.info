/**
 * A project's own dates: the steps with Remind on, for the reminder tick and
 * the board's home (docs/reminders.md, "Project dates").
 */
import type { H3Event } from "h3";
import { fromAbsolute, parseDate, toCalendarDate } from "@internationalized/date";
import { liveFieldsOf, readItemsBatch } from "#core/server/utils/directus-graphql";
import type { ProjectStepInput } from "#core/shared/reminders/rules";
import { stepSpan } from "#core/shared/projects/steps";
import { orgTimeZone } from "#core/shared/org-timezone";
import { contractState } from "#core/shared/vendors/contract-alerts";
import { canOpenStep } from "#core/shared/projects/step-people";
import { staffStep } from "#core/shared/projects/phases";
import { accessRoles } from "./access-snapshot";
import { stepPeopleFrom, stepPeopleSpecs, type PeopleRows } from "./step-people";
import { contractAlertsReady, CONTRACT_FIELDS, termsOf } from "./contract-alerts";

const STEP_NEW_FIELDS = ["record", "remind", "remind_to", "kind_hint"];
/** The home looks this far ahead. */
export const DATES_AHEAD_DAYS = 14;

/** Has `pnpm add:contract-to-project` run (and the layout been recorded)? */
export const projectDatesReady = (): boolean => liveFieldsOf("hoa_project_events", STEP_NEW_FIELDS).length === STEP_NEW_FIELDS.length;

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? idOf((v as { id?: unknown }).id) : String(v));

const STEP_FIELDS = ["id", "title", "status", "event_date", "end_date", "duration_days", "kind_hint", "project.id", "project.title", "project.status"];

/**
 * Remind-on steps that are not done, in a live project, starting by `until`.
 * No first day: a long step ends well after it starts.
 */
const reminding = (orgId: string, until: string) => ({
  organization: { _eq: orgId },
  remind: { _eq: true },
  event_date: { _lte: until },
  _or: [{ status: { _null: true } }, { status: { _nin: ["completed", "archived"] } }],
  project: { status: { _in: ["planning", "active"] } },
});

// ── The reminder run ────────────────────────────────────────────────────────

type Read = <T = any>(collection: string, query: Record<string, unknown>) => Promise<T[]>;

/** The steps with who each is told to. Nothing while the community has projects off. */
export async function readProjectSteps(read: Read, orgId: string, asOf: Date, until: string): Promise<ProjectStepInput[]> {
  const rows = await read("hoa_project_events", {
    filter: reminding(orgId, until),
    fields: [...STEP_FIELDS, "record", "remind_to", "assigned_to", "project.assigned_to.directus_users_id", "project.member_visible", "project.user_created"],
  });
  if (!rows.length) return [];
  const [orgs, members] = await Promise.all([
    read("hoa_organizations", { filter: { id: { _eq: orgId } }, fields: ["id", "modules", "feature_locks"], limit: 1 }),
    read("hoa_members", { filter: { organization: { _eq: orgId }, status: { _eq: "active" }, user: { _nnull: true } }, fields: ["user", "role"] }),
  ]);
  const { gateOn } = await import("./addons");
  if (!gateOn(orgs[0], "projects")) return [];
  const adminRole = useRuntimeConfig().public.directusRoleHoaAdmin;
  const here = new Set<string>();
  const admins: string[] = [];
  for (const m of members) {
    const user = idOf(m.user)!;
    here.add(user);
    if (adminRole && idOf(m.role) === adminRole) admins.push(user);
  }
  // Someone who has left is told nothing, and the next in line is told instead.
  const present = (ids: Array<string | null>) => ids.filter((u): u is string => !!u && here.has(u));
  // Nor is someone chosen who can no longer open the step: who can is read only when anyone was chosen.
  const standing = rows.some((r) => r.remind_to)
    ? (Object.fromEntries(await Promise.all(Object.entries(stepPeopleSpecs(orgId, asOf)).map(async ([k, { collection, ...query }]) => [k, await read(collection, query as Record<string, unknown>)]))) as PeopleRows)
    : null;
  const opens = (r: any): boolean => {
    const maker = idOf(r.project?.user_created);
    const p = standing && stepPeopleFrom(orgId, standing, maker, accessRoles(), asOf).find((x) => x.id === idOf(r.remind_to));
    return !!p && canOpenStep(p, { shown: r.project?.member_visible === true, staffStep: staffStep(r) });
  };
  return rows.map((r) => {
    const chosen = r.remind_to && opens(r) ? present([idOf(r.remind_to)]) : [];
    const assignee = present([idOf(r.assigned_to)]);
    const people = present(((r.project?.assigned_to ?? []) as any[]).map((a) => idOf(a?.directus_users_id)));
    const told = chosen.length ? chosen : assignee.length ? assignee : people;
    return {
      id: String(r.id),
      title: String(r.title || "A step"),
      status: r.status ?? null,
      eventDate: r.event_date ?? null,
      endDate: r.end_date ?? null,
      durationDays: r.duration_days ?? null,
      kind: r.kind_hint ?? null,
      recordId: idOf(r.record),
      projectId: idOf(r.project)!,
      project: String(r.project?.title || "A project"),
      projectStatus: r.project?.status ?? null,
      userIds: [...new Set([...told, ...admins])],
      adminUserIds: admins,
    };
  });
}

// ── Home ────────────────────────────────────────────────────────────────────

export interface ProjectDate {
  id: string;
  projectId: string;
  project: string;
  title: string;
  kind: string | null;
  /** The step's first day, or for a late one its last. */
  date: string;
  late: boolean;
}

/**
 * Dates in the next 14 days and late ones, for admins and board seats. A notice
 * date the contract card shows, or that is already decided there, is left out.
 * One batched read.
 */
export async function projectDatesDue(event: H3Event, orgId: string, now = new Date()): Promise<{ dates: ProjectDate[] }> {
  await requireMoneyRead(event, orgId);
  await requireModule(event, orgId, "projects");
  if (!projectDatesReady()) return { dates: [] };
  const papers = contractAlertsReady()
    ? ["record.id", "record.kind", "record.outcome", "record.ends_on", "record.vendor.status", ...CONTRACT_FIELDS.map((f) => `record.${f}`)]
    : [];
  // A day past the window: the community's today can be ahead of UTC's.
  const until = toCalendarDate(fromAbsolute(now.getTime(), "UTC")).add({ days: DATES_AHEAD_DAYS + 1 }).toString();
  const { rows, org } = (await readItemsBatch({
    rows: { collection: "hoa_project_events", fields: [...STEP_FIELDS, ...papers], filter: reminding(orgId, until), limit: -1 },
    org: { collection: "hoa_organizations", fields: ["id", "modules", "feature_locks", ...liveFieldsOf("hoa_organizations", ["timezone"])], filter: { id: { _eq: orgId } }, limit: 1 },
  })) as Record<string, any[]>;
  if (!rows?.length) return { dates: [] };
  const { gateOn } = await import("./addons");
  const contractCards = gateOn(org?.[0], "vendors");
  const today = toCalendarDate(fromAbsolute(now.getTime(), orgTimeZone(org?.[0])));
  const last = today.add({ days: DATES_AHEAD_DAYS });

  const onContractCard = (r: any, day: string) => {
    const paper = r.record;
    if (!contractCards || r.kind_hint !== "notice" || paper?.kind !== "contract" || paper.outcome !== "accepted" || paper.vendor?.status !== "active") return false;
    const s = contractState(termsOf(paper), today.toString());
    // Or the board has said what it decided for this term, and the card is gone.
    return !!(s?.stage || s?.handled) && s.noticeBy === day;
  };

  const dates: ProjectDate[] = [];
  for (const r of rows) {
    const span = stepSpan(r);
    if (!span) continue;
    const late = parseDate(span.end).compare(today) < 0;
    const start = parseDate(span.start);
    const coming = start.compare(today) >= 0 && start.compare(last) <= 0;
    if ((!late && !coming) || onContractCard(r, span.start)) continue;
    dates.push({
      id: String(r.id),
      projectId: idOf(r.project)!,
      project: String(r.project?.title || "A project"),
      title: String(r.title || "A step"),
      kind: r.kind_hint ?? null,
      date: late ? span.end : span.start,
      late,
    });
  }
  return { dates: dates.sort((a, b) => a.date.localeCompare(b.date)) };
}
