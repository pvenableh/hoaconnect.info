/**
 * POST /api/org/quickbooks/cancel — { orgId } (spec-quickbooks-push §7).
 *
 * "No, that isn't ours": the token is revoked and the connection and link are
 * removed. Only while nothing has been copied. Who: `canConnect`.
 */
import { cancelConfirming } from "#core/server/quickbooks/connect";
import { pushGate, refuseSetup } from "#core/server/quickbooks/setup";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const { orgId, link } = await pushGate(event, raw?.orgId, "canConnect", "Connecting QuickBooks");
  if (link.status !== "confirming") refuseSetup(409, "not_confirming", "There is nothing waiting to be confirmed.");
  await cancelConfirming(orgId, link);
  return { cancelled: true };
});
