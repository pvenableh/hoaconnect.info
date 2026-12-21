/** POST /api/org/quickbooks/outbox/[id]/retry — { orgId }: send a refused or delayed write again (spec-quickbooks-push §8). */
import { readItems, updateItem } from "@directus/sdk";
import { pushGate, refuseSetup } from "#core/server/quickbooks/setup";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const { link } = await pushGate(event, raw?.orgId, "canSettle", "Trying a write again");
  const id = String(getRouterParam(event, "id") ?? "");
  const rows = (await getTypedDirectus().request(
    readItems("quickbooks_outbox" as any, { filter: { id: { _eq: id }, link: { _eq: link.id } }, fields: ["id", "status", "dedupe_key"], limit: 1 } as any)
  )) as Array<{ id: string; status: string; dedupe_key: string }>;
  const row = rows?.[0];
  if (!row) refuseSetup(404, "not_found", "That is not waiting any more.");
  // A wait row clears by itself once what it waits for is there.
  if (row!.dedupe_key.startsWith("wait:") || (row!.status !== "needs_person" && row!.status !== "waiting")) {
    refuseSetup(409, "not_retryable", "This one can't be sent again from here.");
  }
  await getTypedDirectus().request(updateItem("quickbooks_outbox" as any, row!.id, { status: "waiting", reason: null, next_try: null } as any, { fields: ["id"] } as any));
  return { retried: row!.id };
});
