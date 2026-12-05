/**
 * POST /api/org/connections/addon — { orgId|slug, addon, enabled }
 * (docs/spec-connections.md, "Paid add-on and the server check"; Decided 5).
 *
 * Turns a connection category's add-on (`connection_access`,
 * `connection_cameras`) on or off on the band subscription, as the storage
 * toggle does (the Stripe work is core/server/utils/addon-toggle.ts). Turning
 * one off pauses that category's connections; their credentials are kept 90
 * days. Turning one on resumes nothing: an admin resumes each connection.
 *
 * Who: admins (the connections gate: 404 to anyone who knows nothing of
 * connections, 403 to a `security` helper).
 */
import { requireSetsUpConnections } from "#core/server/utils/security-access";
import { toggleAddon } from "#core/server/utils/addon-toggle";
import { isConnectionAddon } from "#core/shared/billing/addons";
import { connectionsOrgId, readConnectionsAs } from "#core/server/connections/admin";
import { pauseConnectionsForAddonChange } from "#core/server/connections/pause";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await connectionsOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer } = await readConnectionsAs(event, orgId, {});
  requireSetsUpConnections(viewer, "Connection add-ons");

  const addon = raw?.addon;
  if (!isConnectionAddon(addon)) throw createError({ statusCode: 400, statusMessage: "Unknown add-on" });
  const enabled = raw?.enabled === true;

  const change = await toggleAddon(orgId, addon, enabled);
  const paused = await pauseConnectionsForAddonChange(orgId, change.before, change.after);
  return { addon, enabled, paused };
});
