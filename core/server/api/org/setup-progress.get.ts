// GET /api/org/setup-progress?orgId=...
//
// The community's setup checklist and state (docs/spec-setup-progress.md):
// each step done or not, required or optional, whether Go live is allowed and
// whether the community is already running. Admins of that community only.
import { readSetupProgressAsAdmin } from "#core/server/utils/setup-progress";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { progress } = await readSetupProgressAsAdmin(event, orgId);
  return progress;
});
