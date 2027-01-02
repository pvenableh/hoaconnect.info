/**
 * "Tell residents about this?" for one project (docs/plan-contract-to-project.md
 * §6.6). Body `{ orgId }` asks what is waiting; with `answer` (a moment's key)
 * it is stored and not asked again; with `made: true` it returns the draft that
 * says there is a project (the wizard's Tell Residents), asked or not.
 *
 * For whoever may send a notice, and only a project residents can see. Nothing
 * is sent or drafted here: the page saves the draft, as the composer does.
 * Until `update_asked` is applied nothing is ever waiting.
 */
import { readItems, updateItem } from "@directus/sdk";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { orgToday } from "#core/server/utils/contract-alerts";
import { answerUpdate, checkUpdates, wizardMoment, type UpdateFacts } from "#core/shared/projects/updates";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const body = await readBody(event);
  const orgId = String(body?.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  await requireAreaWork(event, orgId, "communications");
  await requireModule(event, orgId, "projects");

  const ready = liveFieldsOf("hoa_projects", ["update_asked"]).length > 0;
  const directus = getTypedDirectus();
  const [project] = (await directus.request(
    readItems("hoa_projects", {
      filter: { id: { _eq: id }, organization: { _eq: orgId } },
      fields: ["id", "title", "status", "member_visible", "start_date", "due_date", "completion_date", "date_created", ...(ready ? ["update_asked"] : [])] as any,
      limit: 1,
    }),
  )) as any[];
  if (!project) throw createError({ statusCode: 404, message: "Project not found" });
  if (!project.member_visible || project.status === "archived" || (!ready && !body?.made)) return { moment: null };

  const steps = (await directus.request(
    readItems("hoa_project_events", {
      filter: { project: { _eq: id }, organization: { _eq: orgId } },
      fields: ["id", "title", "status", "type", "is_milestone", "event_date", "end_date", "duration_days", ...liveFieldsOf("hoa_project_events", ["kind_hint"])] as any,
      limit: -1,
    }),
  )) as any[];
  const facts: UpdateFacts = { project, steps };
  const { today } = await orgToday(orgId);

  if (body?.made) return { moment: wizardMoment(facts, today) };

  const answer = typeof body?.answer === "string" ? body.answer : null;
  const found = checkUpdates(facts, project.update_asked, today);
  const state = answer ? answerUpdate(facts, found.state, answer, today) : found.state;
  if (answer || found.changed) await directus.request(updateItem("hoa_projects", id, { update_asked: state } as any));
  // After an answer the page shows nothing more until it is next opened or changed.
  return { moment: answer ? null : found.moment };
});
