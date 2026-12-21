/** GET /api/org/quickbooks/accounts?orgId — the account questions with their choices (spec-quickbooks-push §8). Admin. */
import { readAccountMap } from "#core/server/quickbooks/account-map";
import { pushGate } from "#core/server/quickbooks/setup";

export default defineEventHandler(async (event) => {
  const { orgId, link } = await pushGate(event, getQuery(event).orgId, "canMapAccounts", "Choosing accounts");
  const { questions } = await readAccountMap(orgId, link);
  return { questions };
});
