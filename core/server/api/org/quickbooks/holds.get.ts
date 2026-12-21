/** GET /api/org/quickbooks/holds?orgId — what a person has to settle (spec-quickbooks-push §8). */
import { readItems } from "@directus/sdk";
import { holdView } from "#core/shared/quickbooks/waiting";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { pushGate } from "#core/server/quickbooks/setup";

export default defineEventHandler(async (event) => {
  const { link } = await pushGate(event, getQuery(event).orgId, "canReadStatus", "QuickBooks status");
  const ours = ["amount", "date_created", ...(receivablesFieldsOn() ? ["method", "received_on"] : [])].map((f) => `transaction.${f}`);
  const rows = (await getTypedDirectus().request(
    readItems("quickbooks_holds" as any, {
      filter: { link: { _eq: link.id }, status: { _eq: "open" } },
      fields: ["id", "reason", "qbo_entity", "label", "amount", "day", ...ours],
      sort: ["date_created"],
      limit: 200,
    } as any)
  )) as Array<Record<string, any>>;
  return { holds: (rows ?? []).map(holdView) };
});
