/** GET /api/org/projects/:id/funding?orgId — the funds linked to a project and how they paid for it. For whoever reads the books. */
import { readProjectFunding } from "#core/server/utils/project-funding";

export default defineEventHandler((event) => readProjectFunding(event, String(getQuery(event).orgId ?? ""), String(getRouterParam(event, "id") ?? "")));
