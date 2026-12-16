/**
 * POST /api/org/projects/:id/files — multipart: `orgId`, `file`. Add one file
 * to the project: a PDF, JPEG, PNG or WebP, 4 MB at most. Whoever may edit the
 * project; 404 for another community's project. Stored as a project record
 * file (core/server/utils/project-files.ts) and linked through
 * hoa_projects_files.
 */
import { createItem, readItems } from "@directus/sdk";
import { removeProjectFiles, storeProjectFile } from "#core/server/utils/project-files";
import { MAX_PROJECT_FILES, projectFileOut } from "#core/shared/projects/files";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const parts = (await readMultipartFormData(event)) ?? [];
  const orgId = parts.find((p) => p.name === "orgId" && !p.filename)?.data.toString("utf8").trim() ?? "";
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const meta = await getProjectMeta(id);
  if (meta.organization !== orgId) throw createError({ statusCode: 404, message: "Project not found" });
  const { userId } = await requireProjectsWrite(event, orgId, meta.team);

  const directus = getTypedDirectus();
  const links = (await directus.request(
    readItems("hoa_projects_files" as never, { filter: { hoa_projects_id: { _eq: id } }, fields: ["id"], limit: MAX_PROJECT_FILES } as never)
  )) as unknown[];
  if ((links ?? []).length >= MAX_PROJECT_FILES) {
    throw createError({ statusCode: 409, message: `A project holds ${MAX_PROJECT_FILES} files at most. Remove one first.` });
  }

  const stored = await storeProjectFile(orgId, userId, parts.find((p) => p.name === "file" && p.filename));
  try {
    await directus.request(createItem("hoa_projects_files" as never, { hoa_projects_id: id, directus_files_id: stored.id } as never));
  } catch (e) {
    // Nothing names the file, so nothing would ever show or remove it.
    await removeProjectFiles(orgId, [stored.id]);
    throw e;
  }
  return {
    file: projectFileOut({
      directus_files_id: { id: stored.id, type: stored.type, filename_download: stored.filename, filesize: stored.bytes },
    }),
  };
});
