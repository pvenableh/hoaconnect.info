/** GET /api/org/projects/dates-due?orgId — project dates coming up or late, for the board's home (docs/reminders.md). */
import { bankOrgId } from "#core/server/utils/bank";
import { projectDatesDue } from "#core/server/utils/project-dates";

export default defineEventHandler(async (event) => projectDatesDue(event, await bankOrgId(event, getQuery(event).orgId)));
