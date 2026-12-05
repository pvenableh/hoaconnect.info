/**
 * GET /api/org/security/cameras/:id/snapshot?orgId|slug
 * (docs/spec-connections.md, "Routes"): the camera's latest image, straight
 * from the provider, `Cache-Control: private, no-store`. Never cached here.
 *
 * Who: admins and the `security` area (404 to anyone else); the `security`
 * module; the `connection_cameras` add-on (402). Logs `camera_snapshot` with
 * the camera id as the subject before answering. A camera with no image
 * (offline) answers 404 `no_snapshot` and logs nothing (nothing was shown).
 */
import { cameraCall, cameraIdOf, logCameraView, readCamerasAs } from "#core/server/connections/camera-routes";
import { MAX_VIEW_SUBJECT_LENGTH } from "#core/shared/connections/records";

export default defineEventHandler(async (event) => {
  const caller = await readCamerasAs(event);
  const id = cameraIdOf(event, MAX_VIEW_SUBJECT_LENGTH);

  const image = await cameraCall(caller, (a) => a.snapshot(id));
  if (!image) throw createError({ statusCode: 404, statusMessage: "This camera has no image right now.", data: { reason: "no_snapshot" } });

  await logCameraView(caller, "camera_snapshot", id);
  setResponseHeader(event, "Content-Type", image.contentType);
  setResponseHeader(event, "Cache-Control", "private, no-store");
  setResponseHeader(event, "X-Content-Type-Options", "nosniff");
  setResponseHeader(event, "Content-Disposition", "inline");
  return Buffer.from(image.bytes);
});
