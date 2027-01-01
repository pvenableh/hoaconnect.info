/** GET /api/org/money/payment-files/:id?orgId — one of those documents. */
import { bankOrgId } from "#core/server/utils/bank";
import { streamForOwners } from "#core/server/utils/transaction-files";

export default defineEventHandler(async (event) => streamForOwners(event, await bankOrgId(event, getQuery(event).orgId), String(getRouterParam(event, "id") ?? "")));
