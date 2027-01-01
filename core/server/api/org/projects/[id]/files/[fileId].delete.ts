/**
 * DELETE /api/org/projects/:id/files/:fileId?orgId= — take a file off the
 * project. The file is deleted too when it is the project's own and nothing
 * else names it. Whoever may edit the project.
 */
import { deleteItems, readItems } from "@directus/sdk";
import { removeProjectFiles } from "#core/server/utils/project-files";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  const fileId = getRouterParam(event, "fileId");
  const orgId = String(getQuery(event).orgId || "");
  if (!id || !fileId) throw createError({ statusCode: 400, message: "id and fileId are required" });
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const meta = await getProjectMeta(id);
  if (meta.organization !== orgId) throw createError({ statusCode: 404, message: "Project not found" });
  await requireProjectsWrite(event, orgId, meta.team);

  const directus = getTypedDirectus();
  const links = (await directus.request(
    readItems("hoa_projects_files" as never, {
      filter: { hoa_projects_id: { _eq: id }, directus_files_id: { _eq: fileId } },
      fields: ["id"],
      limit: -1,
    } as never)
  )) as { id: number | string }[];
  if (!links?.length) throw createError({ statusCode: 404, message: "That file isn't on this project." });

  await directus.request(deleteItems("hoa_projects_files" as never, links.map((l) => l.id) as never));
  // Off the project's steps too: a step shows only papers the project still has.
  const onSteps = (await directus.request(
    readItems("hoa_project_events_files" as never, {
      filter: { directus_files_id: { _eq: fileId }, hoa_project_events_id: { project: { _eq: id } } },
      fields: ["id"],
      limit: -1,
    } as never)
  )) as { id: number | string }[];
  if (onSteps?.length) await directus.request(deleteItems("hoa_project_events_files" as never, onSteps.map((l) => l.id) as never));
  const deleted = await removeProjectFiles(orgId, [fileId]);
  return { detached: fileId, deleted: deleted.includes(fileId) };
});
