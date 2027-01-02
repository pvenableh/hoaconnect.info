/** PUT /api/org/projects/:id/home-owed { orgId, on, homes: [{ unitId, owed }] } — what each home still owes on the project. */
import { saveHomeOwed } from "#core/server/utils/project-home-owed";

export default defineEventHandler(async (event) => {
  const body = ((await readBody(event)) ?? {}) as { orgId?: unknown; on?: unknown; homes?: unknown };
  return saveHomeOwed(event, String(body.orgId ?? ""), String(getRouterParam(event, "id") ?? ""), body);
});
