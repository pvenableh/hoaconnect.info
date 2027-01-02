/** GET /api/org/projects/:id/home-costs?orgId — what the project cost the caller's own homes; every home for whoever reads the books. */
import { readHomeCosts } from "#core/server/utils/project-home-costs";

export default defineEventHandler((event) => readHomeCosts(event, String(getQuery(event).orgId ?? ""), String(getRouterParam(event, "id") ?? "")));
