/**
 * What the camera routes share (docs/spec-connections.md, "Routes":
 * /api/org/security/cameras/*), in the order access-routes.ts keeps:
 *
 *   1. who (404 to anyone who may not see camera data: members learn nothing),
 *   2. the `security` module (404 `module_off`),
 *   3. the `connection_cameras` add-on (402),
 *   4. the provider: the camera list through the 30-second list cache,
 *      snapshots and live links through withConnection always,
 *   5. ONE view row, written before the answer (a failed write fails it).
 *
 * The connection: the oldest camera connection that is not paused; with only
 * paused ones, the oldest paused one (withConnection answers 409
 * `connection_paused`); with none, 404 `no_connection`.
 */
import type { H3Event } from "h3";
import type { BatchSpec } from "#core/server/utils/directus-graphql";
import { requireAddon, requireModule } from "#core/server/utils/addons";
import { requireSeesConnectionData } from "#core/server/utils/security-access";
import type { CameraAdapter } from "#core/shared/connections/categories";
import type { ConnectionViewKind } from "#core/shared/connections/records";
import { connectionsOrgId, readConnectionsAs } from "./admin";
import { chooseAccessConnection, type AccessCaller } from "./access-routes";
import { CONNECTION_SECRET_FIELDS, withConnection, type SealedConnectionRow } from "./call";
import { cachedList } from "./list-cache";
import { logConnectionView } from "./views";

/** Every camera connection of the community, oldest first, with the sealed secret (adapter path only). */
export function cameraConnectionsSpec(orgId: string): BatchSpec {
  return {
    collection: "hoa_connections",
    filter: { organization: { _eq: orgId }, category: { _eq: "cameras" } },
    fields: CONNECTION_SECRET_FIELDS,
    sort: ["date_created", "id"],
    limit: -1,
  };
}

/** The connection the Cameras tab reads: the oldest not paused, else the oldest. */
export const chooseCameraConnection = chooseAccessConnection;

export const NO_CAMERA_CONNECTION_TEXT = "This community has no camera connection yet. An admin can add one in Setup › Connections.";

export type CameraCaller = AccessCaller;

/** Steps 1–3 and the connection, in one read. */
export async function readCamerasAs(event: H3Event): Promise<CameraCaller> {
  const q = getQuery(event);
  const orgId = await connectionsOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows, userId } = await readConnectionsAs(event, orgId, { cameras: cameraConnectionsSpec(orgId) });
  requireSeesConnectionData(viewer);
  await requireModule(event, orgId, "security");
  await requireAddon(event, orgId, "connection_cameras");
  const row = chooseCameraConnection(rows.cameras as SealedConnectionRow[] | undefined);
  if (!row) throw createError({ statusCode: 404, statusMessage: NO_CAMERA_CONNECTION_TEXT, data: { reason: "no_connection" } });
  return { orgId, userId, row, admin: viewer.admin, roster: null };
}

/** The camera list through the cache. A paused connection is never answered from the cache. */
export function cameraList(caller: CameraCaller) {
  const call = () => withConnection(caller.row, (a) => (a as CameraAdapter).listCameras());
  if (caller.row.status === "paused") return call();
  return cachedList({ orgId: caller.orgId, connectionId: caller.row.id, secret: caller.row.secret, kind: "cameras" }, call);
}

/** A camera call that is never cached (snapshots, live links). */
export function cameraCall<T>(caller: CameraCaller, run: (adapter: CameraAdapter) => Promise<T>): Promise<T> {
  return withConnection(caller.row, (a) => run(a as CameraAdapter));
}

/** Step 5: the view row, before the answer. */
export function logCameraView(caller: CameraCaller, kind: ConnectionViewKind, subject?: string | null): Promise<void> {
  return logConnectionView({ orgId: caller.orgId, connectionId: caller.row.id, userId: caller.userId, kind, subject });
}

/** A camera id from the route: 400 when missing or too long for the log. */
export function cameraIdOf(event: H3Event, maxLength: number): string {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id || id.length > maxLength) throw createError({ statusCode: 400, statusMessage: "A camera id is required." });
  return id;
}
