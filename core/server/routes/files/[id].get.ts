/**
 * GET /files/:id — a link to a file for a person, not for an <img>: where an old
 * email's attachment lands. Signed in, it goes to the asset proxy, which decides
 * access; signed out, to sign-in, which comes back here.
 */
import { FILE_OPEN_PATH, isFileOpenPath } from "#core/shared/domains/redirects";

export default defineEventHandler(async (event) => {
  const path = `${FILE_OPEN_PATH}/${(getRouterParam(event, "id") ?? "").toLowerCase()}`;
  if (!isFileOpenPath(path)) throw createError({ statusCode: 404, statusMessage: "File not found" });
  const session = await getUserSession(event);
  if (!session.user) return sendRedirect(event, `/auth/login?redirect=${encodeURIComponent(path)}`, 302);
  return sendRedirect(event, `/api/directus/assets/${path.slice(FILE_OPEN_PATH.length + 1)}`, 302);
});
