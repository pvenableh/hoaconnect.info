/**
 * GET /api/org/money/pay-links/summary?orgId= — Setup › Payments' "Paying
 * from a link" section (docs/spec-pay-link.md §6.4). Admin only. One read.
 * Answers `{ on, available, active }`: the community's switch, whether the
 * platform has links on at all (the secret is set), and how many links still
 * work (unrevoked, unexpired).
 */
import { featureIsOn } from "#core/shared/features/feature-state";
import { payLinksEnabled } from "#core/server/utils/pay-links";
import { schemaMissing } from "#core/server/utils/quickbooks";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "payments");
  const org = { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "modules", "feature_locks"], limit: 1 };
  const active = {
    collection: "pay_links",
    count: "*" as const,
    filter: { _and: [{ organization: { _eq: orgId } }, { revoked_at: { _null: true } }, { expires_at: { _gt: new Date().toISOString() } }] },
  };
  let read: Record<string, any[]>;
  try {
    read = await readItemsBatch({ org, active });
  } catch (e) {
    if (!schemaMissing(e)) throw e;
    read = { ...(await readItemsBatch({ org })), active: [] };
  }
  const orgRow = (read.org ?? [])[0] ?? null;
  return { on: !!orgRow && featureIsOn({ modules: orgRow.modules, feature_locks: orgRow.feature_locks }, "pay_links"), available: payLinksEnabled(), active: Number((read.active ?? [])[0]?.count ?? 0) || 0 };
});
