/**
 * GET /api/org/security/access/events/:id/photo?orgId|slug&near&feed
 * (docs/spec-connections.md, "Routes"): the entry photo's bytes, straight from
 * the provider, `Cache-Control: private, no-store`. Never cached here either.
 *
 * Who: admins and the `security` area (404 to anyone else); the `security`
 * module; the `connection_access` add-on (402). Logs `event_photo` with the
 * event id as the subject before answering. An event without a photo answers
 * 404 `no_photo` and logs nothing (nothing was shown).
 *
 * `feed=1`: the photo as the Activity feed shows it, beside its entry. The
 * feed page that listed the entry was logged once (`event_list`), and that row
 * covers the photos on it, so this read writes no row of its own (Peter,
 * 2026-12-17: the feed shows its photos up front; one row per page, not one
 * per face). Who may ask is unchanged. Without `feed`, a photo read on its own
 * is still logged.
 *
 * `near` (optional): where the event's page started in the feed
 * ((page - 1) × perPage), for a provider that must look the event up again
 * (Swiftlane has no single-event read).
 */
import { logAccessView, readAccessAs } from "#core/server/connections/access-routes";
import { withConnection } from "#core/server/connections/call";
import { MAX_VIEW_SUBJECT_LENGTH } from "#core/shared/connections/records";
import type { AccessControlAdapter } from "#core/shared/connections/categories";

const MAX_NEAR = 100_000;

export default defineEventHandler(async (event) => {
  const caller = await readAccessAs(event);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id || id.length > MAX_VIEW_SUBJECT_LENGTH) throw createError({ statusCode: 400, statusMessage: "An event id is required." });

  const nearRaw = getQuery(event).near;
  const near = nearRaw === undefined || nearRaw === "" ? null : Number(nearRaw);
  if (near !== null && (!Number.isInteger(near) || near < 0 || near > MAX_NEAR)) {
    throw createError({ statusCode: 400, statusMessage: "near must be a position in the feed.", data: { reason: "bad_filter" } });
  }

  const photo = await withConnection(caller.row, (a) => (a as AccessControlAdapter).eventPhoto(id, { near }));
  if (!photo) throw createError({ statusCode: 404, statusMessage: "This entry has no photo.", data: { reason: "no_photo" } });

  const q = getQuery(event).feed;
  if (q !== "1" && q !== 1) await logAccessView(caller, "event_photo", id);
  setResponseHeader(event, "Content-Type", photo.contentType);
  setResponseHeader(event, "Cache-Control", "private, no-store");
  setResponseHeader(event, "X-Content-Type-Options", "nosniff");
  setResponseHeader(event, "Content-Disposition", "inline");
  return Buffer.from(photo.bytes);
});
