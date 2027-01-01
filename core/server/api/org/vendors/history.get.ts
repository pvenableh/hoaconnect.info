/** GET /api/org/vendors/history?orgId — each vendor's standing, people and papers, for the vendor list (docs/spec-vendor-history.md). */
import { bankOrgId } from "#core/server/utils/bank";
import { vendorStandings } from "#core/server/utils/vendor-history";

export default defineEventHandler(async (event) => vendorStandings(event, await bankOrgId(event, getQuery(event).orgId)));
