/**
 * GET /api/org/security/cameras?orgId|slug (docs/spec-connections.md,
 * "Routes"): the community's cameras, for the Cameras tab.
 *
 * Who: admins and the `security` area (404 to anyone else); the `security`
 * module; the `connection_cameras` add-on (402). Read through the 30-second
 * list cache; logs `camera_list` before answering, on a cache hit too.
 * `live` says whether the provider has a player to open (the demo has none).
 */
import { accessConnectionOut } from "#core/server/connections/access-routes";
import { cameraList, logCameraView, readCamerasAs } from "#core/server/connections/camera-routes";

export default defineEventHandler(async (event) => {
  const caller = await readCamerasAs(event);
  const cameras = await cameraList(caller);
  await logCameraView(caller, "camera_list");
  return { connection: accessConnectionOut(caller.row), live: caller.row.provider !== "demo", cameras };
});
