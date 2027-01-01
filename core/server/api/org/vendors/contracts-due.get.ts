/** GET /api/org/vendors/contracts-due?orgId — contracts about to renew or end, for the board's home (docs/spec-contract-alerts.md). */
import { bankOrgId } from "#core/server/utils/bank";
import { contractsDue } from "#core/server/utils/contract-alerts";

export default defineEventHandler(async (event) => contractsDue(event, await bankOrgId(event, getQuery(event).orgId)));
