/**
 * GET /api/org/security/cameras/:id/live?orgId|slug
 * (docs/spec-connections.md, "Routes"): `{ url }` of the vendor's own player
 * for this camera. No video passes through HOA Connect; the page opens the
 * link in a new tab. `Cache-Control: private, no-store` (the link may carry
 * a short-lived grant).
 *
 * Who: admins and the `security` area (404 to anyone else); the `security`
 * module; the `connection_cameras` add-on (402). Logs `camera_live` with the
 * camera id as the subject before answering. A provider with no player (the
 * demo) or an unknown camera answers 404 `no_live` and logs nothing.
 */
import { cameraCall, cameraIdOf, logCameraView, readCamerasAs } from "#core/server/connections/camera-routes";
import { MAX_VIEW_SUBJECT_LENGTH } from "#core/shared/connections/records";

export default defineEventHandler(async (event) => {
  const caller = await readCamerasAs(event);
  const id = cameraIdOf(event, MAX_VIEW_SUBJECT_LENGTH);

  const url = await cameraCall(caller, (a) => a.liveUrl(id));
  if (!url) throw createError({ statusCode: 404, statusMessage: "Live view isn't available for this camera.", data: { reason: "no_live" } });

  await logCameraView(caller, "camera_live", id);
  setResponseHeader(event, "Cache-Control", "private, no-store");
  return { url };
});
