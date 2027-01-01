/** GET /api/org/vendors/:id?orgId — one vendor: its people, papers, payments and projects. */
import { bankOrgId } from "#core/server/utils/bank";
import { vendorProfile } from "#core/server/utils/vendor-history";

export default defineEventHandler(async (event) => vendorProfile(event, await bankOrgId(event, getQuery(event).orgId), String(getRouterParam(event, "id") ?? "")));
