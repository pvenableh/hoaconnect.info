import { readItems, updateItem } from "@directus/sdk";
import { bankRefId } from "#core/server/utils/bank";
import { computeEndDate } from "#core/shared/projects/schedule";
import { startAfterMove, stepLinksFrom, stepReminderFrom, stepStartFields } from "#core/server/utils/step-links";

/**
 * Update an event. Write access checked via its parent project's team. The
 * project's start moves with the day work starts (startAfterMove).
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const body = await readBody(event);
  const orgId = String(body?.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const directus = getTypedDirectus();
  const rows = await directus.request(
    readItems("hoa_project_events", {
      filter: { id: { _eq: id } },
      fields: ["id", "organization", "duration_days", ...stepStartFields(), { project: ["id", "team", "start_date", "member_visible", "user_created"] }] as any,
      limit: 1,
    })
  );
  const ev = (rows || [])[0] as any;
  if (!ev || ev.organization !== orgId) throw createError({ statusCode: 404, message: "Event not found" });
  const teamId = typeof ev.project?.team === "string" ? ev.project.team : ev.project?.team?.id ?? null;
  await requireProjectsWrite(event, orgId, teamId);

  const patch: Record<string, any> = {};
  const FIELDS = [
    "status", "title", "description", "type", "event_date", "duration_days",
    "is_milestone", "depends_on", "assigned_to", "approval", "cost_amount", "sort",
  ];
  for (const f of FIELDS) if (f in body) patch[f] = body[f];

  // Links being written are confirmed to belong to THIS community first (see
  // task-links.ts). A null / empty value is a clear and needs no check.
  if (patch.depends_on) {
    await requireInOrg("hoa_project_events", String(patch.depends_on), orgId, "Milestone not found");
  }
  if (patch.assigned_to) await requireOrgMembers(orgId, [String(patch.assigned_to)]);

  const projectId = typeof ev.project === "string" ? ev.project : ev.project?.id;
  Object.assign(patch, await stepLinksFrom(event, orgId, String(projectId ?? ""), body, id));
  Object.assign(patch, await stepReminderFrom(orgId, body, "event_date" in body ? body.event_date : ev.event_date, {
    shown: ev.project?.member_visible === true,
    maker: bankRefId(ev.project?.user_created),
    step: ev,
  }));

  // Recompute end_date whenever the start or duration shifts.
  const nextStart = "event_date" in body ? body.event_date : ev.event_date;
  const nextDur = "duration_days" in body ? body.duration_days : ev.duration_days;
  if ("event_date" in body || "duration_days" in body) {
    patch.end_date = nextStart && nextDur ? computeEndDate(nextStart, Number(nextDur)) : null;
  }

  const updated = await directus.request(updateItem("hoa_project_events", id, patch as any));
  const start = "event_date" in body ? startAfterMove(ev.project?.start_date, ev, body.event_date) : null;
  if (start && projectId) await directus.request(updateItem("hoa_projects", String(projectId), { start_date: start } as any));
  return updated;
});
