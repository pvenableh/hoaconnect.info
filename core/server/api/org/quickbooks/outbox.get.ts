/** GET /api/org/quickbooks/outbox?orgId — what is waiting to be written, needs-a-person first (spec-quickbooks-push §8). */
import { outboxView } from "#core/shared/quickbooks/waiting";
import { readOutbox } from "#core/server/quickbooks/push";
import { pushGate } from "#core/server/quickbooks/setup";

export default defineEventHandler(async (event) => {
  const { link } = await pushGate(event, getQuery(event).orgId, "canReadStatus", "QuickBooks status");
  return outboxView((await readOutbox(link.id)) as any);
});
