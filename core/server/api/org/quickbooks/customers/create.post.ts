/**
 * POST /api/org/quickbooks/customers/create — { orgId, unitIds } (spec-quickbooks-push §3.4).
 * A household is added to QuickBooks only when a person clicks. The name sent
 * is the unit and the owner's last name, nothing else.
 */
import { createItems, readItems } from "@directus/sdk";
import { customerDisplayName, requestIdOf } from "#core/shared/quickbooks/push";
import { readItemsBatch, type ReadSpec } from "#core/server/utils/directus-graphql";
import { refId } from "#core/server/quickbooks/oauth";
import { pushGate, refuseSetup } from "#core/server/quickbooks/setup";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const { orgId, link } = await pushGate(event, raw?.orgId, "canMatchCustomers", "Adding customers to QuickBooks");
  const asked = Array.isArray(raw?.unitIds) ? [...new Set((raw.unitIds as unknown[]).filter((x): x is string => typeof x === "string" && !!x))] : [];
  if (!asked.length || asked.length > 200) refuseSetup(400, "bad_units", "Choose up to 200 homes.");

  const org = { organization: { _eq: orgId } };
  const read = (await readItemsBatch({
    units: { collection: "hoa_units", filter: { ...org, id: { _in: asked } }, fields: ["id", "unit_number"], limit: -1 },
    owners: { collection: "hoa_member_units", filter: { unit_id: { _in: asked } }, fields: ["unit_id", "end_date", "member_type", "is_primary_unit", "member_id.last_name", "member_id.status"], limit: -1 },
    matched: { collection: "quickbooks_customer_map", filter: { link: { _eq: link.id }, status: { _eq: "confirmed" } }, fields: ["unit"], limit: -1 },
  } as Record<string, ReadSpec>)) as Record<string, any[]>;
  const existing = (await getTypedDirectus().request(
    readItems("quickbooks_outbox" as any, { filter: { link: { _eq: link.id }, kind: { _eq: "customer" } }, fields: ["dedupe_key"], limit: -1 } as any)
  )) as Array<{ dedupe_key: string }>;
  const taken = new Set([...(existing ?? []).map((r) => r.dedupe_key), ...(read.matched ?? []).map((m) => `cust:${refId(m.unit)}`)]);

  const creates = (read.units ?? [])
    .filter((u) => !taken.has(`cust:${u.id}`) && String(u.unit_number ?? "").trim())
    .map((u) => {
      const mine = (read.owners ?? []).filter((o) => refId(o.unit_id) === String(u.id) && !o.end_date && o.member_type !== "tenant" && o.member_id?.status === "active");
      const owner = mine.find((o) => o.is_primary_unit) ?? mine[0];
      const key = `cust:${u.id}`;
      return {
        organization: orgId,
        link: link.id,
        kind: "customer",
        source_collection: "hoa_units",
        source_id: u.id,
        dedupe_key: key,
        request_id: requestIdOf(key),
        payload_hash: "",
        label: customerDisplayName(String(u.unit_number), owner?.member_id?.last_name ?? null),
        status: "waiting",
        attempts: 0,
      };
    });
  if (creates.length) await getTypedDirectus().request(createItems("quickbooks_outbox" as any, creates as any, { fields: ["id"] } as any));
  return { added: creates.length, skipped: asked.length - creates.length };
});
