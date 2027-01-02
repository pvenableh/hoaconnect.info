/**
 * What a project step links to beyond the project itself
 * (docs/spec-project-story.md): the meeting it was decided at, and which of the
 * project's own files are its papers. Each is confirmed before it is written:
 * the meeting is this community's and one the caller may see, the files are
 * already on this project.
 */
import type { H3Event } from "h3";
import { readItems } from "@directus/sdk";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { requireStepReaders } from "#core/server/utils/step-people";
import { staffStep } from "#core/shared/projects/phases";
import { meetingByIdSpec, readMeetingCaller, requireVisibleMeeting } from "#core/server/utils/meeting-audience";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "object" ? (v.id ?? null) : String(v));

/** The part of a step's write that `meeting` and `files` (file ids) ask for; {} when the body names neither. */
export async function stepLinksFrom(event: H3Event, orgId: string, projectId: string, body: Record<string, any>, stepId?: string): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  if ("meeting" in body && liveFieldsOf("hoa_project_events", ["meeting"]).length) {
    const meeting = body.meeting ? String(body.meeting) : null;
    if (meeting) {
      const { viewer, rows } = await readMeetingCaller(event, orgId, { meeting: meetingByIdSpec(orgId, meeting) });
      requireVisibleMeeting(rows.meeting[0], orgId, viewer);
    }
    out.meeting = meeting;
  }
  if (Array.isArray(body.files)) {
    const wanted = [...new Set(body.files.map(String))] as string[];
    const directus = getTypedDirectus();
    const onProject = wanted.length
      ? ((await directus.request(
          readItems("hoa_projects_files" as never, { filter: { hoa_projects_id: { _eq: projectId }, directus_files_id: { _in: wanted } }, fields: ["directus_files_id"], limit: -1 } as never),
        )) as any[])
      : [];
    const ours = new Set(onProject.map((l) => idOf(l.directus_files_id)));
    if (wanted.some((id) => !ours.has(id))) throw createError({ statusCode: 404, message: "That file isn't on this project." });
    const links = stepId
      ? ((await directus.request(
          readItems("hoa_project_events_files" as never, { filter: { hoa_project_events_id: { _eq: stepId } }, fields: ["id", "directus_files_id"], limit: -1 } as never),
        )) as any[])
      : [];
    const has = new Set(links.map((l) => idOf(l.directus_files_id)));
    out.files = {
      create: wanted.filter((id) => !has.has(id)).map((id) => ({ directus_files_id: id })),
      update: [],
      delete: links.filter((l) => !wanted.includes(String(idOf(l.directus_files_id)))).map((l) => l.id),
    };
  }
  return out;
}

/** "Remind us" on a step, and who is told (docs/reminders.md, "Project dates"). */
export const STEP_REMINDER_FIELDS = ["remind", "remind_to"] as const;

/** Has `pnpm add:contract-to-project` run? Until then the step sheet does not offer it and nothing of it is written. */
export const stepRemindersReady = (): boolean => liveFieldsOf("hoa_project_events", STEP_REMINDER_FIELDS).length === STEP_REMINDER_FIELDS.length;

/**
 * The part of a step's write that `remind` and `remind_to` ask for. `date` is
 * the step's day once this write is made: a step with none cannot remind.
 * Whoever is told can open the step (requireStepReaders). `on` is the step's
 * project, and the step itself when it exists.
 */
export async function stepReminderFrom(
  orgId: string,
  body: Record<string, any>,
  date: unknown,
  on: { shown: boolean; maker: string | null; step?: { kind_hint?: string | null } },
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  if (!stepRemindersReady()) return out;
  if (!date) {
    if ("remind" in body || "event_date" in body) out.remind = false;
  } else if ("remind" in body) out.remind = body.remind === true;
  if ("remind_to" in body) {
    const to = body.remind_to ? String(body.remind_to) : null;
    if (to) await requireStepReaders(orgId, [{ id: to, staffStep: staffStep(on.step) }], on);
    out.remind_to = to;
  }
  return out;
}

/** What a moved step is read with, to know whether the project's start goes with it. */
export const stepStartFields = (): string[] => ["event_date", ...liveFieldsOf("hoa_project_events", ["kind_hint"])];

/**
 * The project's new start when the day work starts moves (the wizard's `start`
 * step), or null. Only when the project started on the step's old day: a second
 * contract's start, or a start someone set apart, moves on its own. Taking the
 * step's date away leaves the project's.
 */
export function startAfterMove(start: unknown, step: { kind_hint?: unknown; event_date?: unknown } | null | undefined, to: unknown): string | null {
  const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
  const from = day(step?.event_date);
  const next = day(to);
  return step?.kind_hint === "start" && from && next && next !== from && day(start) === from ? next : null;
}
