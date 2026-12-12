/**
 * GET /api/org/inquiries/assignees?orgId= — who a request can be assigned to
 * (core/server/utils/request-assignees.ts), for the queue's person sheet and
 * the board's drag-to-person strip (docs/plan-ux-rollout.md W7.1).
 *
 * Who: whoever works the requests (requestScope: admin, the `inquiries` area,
 * or `violations` alone). The two reads ride with the access snapshot as one
 * request and nothing is returned before the gate.
 */
import { requireOrgId, readBeforeGate } from "#core/server/utils/area-reads";
import { requestScope } from "#core/server/utils/area-requests";
import { assigneeRoles, assigneeSpecs, assigneesFrom } from "#core/server/utils/request-assignees";

export default defineEventHandler(async (event) => {
  const orgId = requireOrgId(getQuery(event).orgId);
  const roles = assigneeRoles();
  const read = await readBeforeGate(event, orgId, assigneeSpecs(orgId, roles));
  await requestScope(event, orgId);
  return { people: assigneesFrom(await read.rows(), roles) };
});
