/**
 * DELETE /api/org/connections/:id?orgId|slug (docs/spec-connections.md,
 * "Routes"): the row goes, and its sealed credentials with it. The view log
 * keeps its rows (their `connection` becomes null) for the audit.
 *
 * A Plaid connection removes its Item at Plaid first (Plaid bills each Item
 * while the token is valid): a failure answers 502 and keeps the row.
 *
 * Who: admins. No add-on needed: an admin can always remove credentials.
 */
import { deleteItem } from "@directus/sdk";
import { requireSetsUpConnections } from "#core/server/utils/security-access";
import { clearConnectionCache } from "#core/server/connections/list-cache";
import { dropPlaidItem, readSealedBankConnection } from "#core/server/utils/bank";
import { connectionParam, connectionSpec, connectionsOrgId, readConnectionsAs, refuseConnection } from "#core/server/connections/admin";

export default defineEventHandler(async (event) => {
  const id = connectionParam(event);
  const q = getQuery(event);
  const orgId = await connectionsOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readConnectionsAs(event, orgId, { connection: connectionSpec(orgId, id) });
  requireSetsUpConnections(viewer, "Deleting a connection");
  if (!rows.connection?.[0]) refuseConnection(404, "not_found");

  if (rows.connection?.[0]?.provider === "plaid") {
    const sealed = await readSealedBankConnection(orgId, id);
    if (sealed) await dropPlaidItem(sealed);
  }
  await getTypedDirectus().request(deleteItem("hoa_connections" as any, id));
  clearConnectionCache([id]);
  return { deleted: id };
});
