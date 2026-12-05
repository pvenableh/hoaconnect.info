/**
 * DELETE /api/org/connections/:id?orgId|slug (docs/spec-connections.md,
 * "Routes"): the row goes, and its sealed credentials with it. The view log
 * keeps its rows (their `connection` becomes null) for the audit.
 *
 * Who: admins. No add-on needed: an admin can always remove credentials.
 */
import { deleteItem } from "@directus/sdk";
import { requireSetsUpConnections } from "#core/server/utils/security-access";
import { clearConnectionCache } from "#core/server/connections/list-cache";
import { connectionParam, connectionSpec, connectionsOrgId, readConnectionsAs, refuseConnection } from "#core/server/connections/admin";

export default defineEventHandler(async (event) => {
  const id = connectionParam(event);
  const q = getQuery(event);
  const orgId = await connectionsOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readConnectionsAs(event, orgId, { connection: connectionSpec(orgId, id) });
  requireSetsUpConnections(viewer, "Deleting a connection");
  if (!rows.connection?.[0]) refuseConnection(404, "not_found");

  await getTypedDirectus().request(deleteItem("hoa_connections" as any, id));
  clearConnectionCache([id]);
  return { deleted: id };
});
