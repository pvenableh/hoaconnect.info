/**
 * Building access (server-side enforcement) — the gate file for the
 * `security` area in AREAS (docs/spec-connections.md, "Who sees what";
 * Decided 3).
 *
 *   see    = org admin ∪ a manager with the `security` grant
 *            ∪ a helper or committee holding it
 *   set up = org admin only
 *
 * Seeing is door activity, entry photos, people, doors, cameras, snapshots and
 * live view, every one logged in hoa_connection_views before the route
 * answers. Setting up is adding, changing, testing, pausing and deleting a
 * connection, and reading that log. A board seat alone does neither.
 *
 * Every read and write goes through /api/org/connections and
 * /api/org/security (steps 2 to 5) with the app's token: neither collection
 * has a Directus policy, so a helper is a plain HOA Member in Directus. The
 * routes resolve the caller with the role context (`ctx.areas.security` comes
 * from AREAS), make a ConnectionViewer (core/shared/connections/access.ts) and
 * ask here.
 *
 * Members learn nothing, not even that a connection exists: anyone who may
 * neither see nor set up gets 404, never 403.
 */
import type { H3Event } from "h3";
import {
  canSeeConnectionData,
  canSetUpConnections,
  knowsOfConnections,
  type ConnectionViewer,
} from "#core/shared/connections/access";

const notFound = () => createError({ statusCode: 404, statusMessage: "Not found" });

/** 404 unless the caller may see door and camera data (admin, or works `security`). */
export function requireSeesConnectionData(viewer: ConnectionViewer): void {
  if (!canSeeConnectionData(viewer)) throw notFound();
}

/**
 * Admin only. 404 for anyone who does not know connections exist; 403 for a
 * `security` helper, who sees the data but does not set it up.
 */
export function requireSetsUpConnections(viewer: ConnectionViewer, what = "This"): void {
  if (canSetUpConnections(viewer)) return;
  if (!knowsOfConnections(viewer)) throw notFound();
  throw createError({ statusCode: 403, statusMessage: `${what} is for this community's admins.` });
}

/**
 * 403 unless the caller works the `security` area in `orgId` as admin, a
 * manager grant or a helper grant (no board seat): for a route that only
 * needs the area, as meeting-access.ts does for meetings.
 */
export function requireSecurityWork(event: H3Event, orgId: string) {
  return requireAreaWork(event, orgId, "security");
}
