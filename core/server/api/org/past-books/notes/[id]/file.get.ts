/**
 * GET /api/org/past-books/notes/:id/file?orgId — the photo an owner added to a
 * Something Looks Wrong note (package PB.7a), streamed through the server.
 * Filed in Records › Opening balances with the `record-` mark, so the asset
 * proxy serves it to no one; this route is the way in.
 *
 * Who: admins, `money:read`, the bookkeeper; then payments or funds.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { streamNoteFile } from "#core/server/utils/earlier-history";

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const id = String(getRouterParam(event, "id") || "");
  if (!id) throw createError({ statusCode: 400, message: "Choose a note." });
  return streamNoteFile(event, orgId, id);
});
