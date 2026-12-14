/**
 * POST /api/org/past-books/rows/:id/notes — { orgId, note } (docs/spec-past-books.md
 * §15 PB.11): a note on a past bank row. It changes no figure. Whoever reads
 * Past Years may note, and a past books helper; a helper's note is logged
 * under their name. Only rows before the books' start (or uploaded).
 */
import { bankOrgId } from "#core/server/utils/bank";
import { addRowNote } from "#core/server/utils/past-helpers";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event).catch(() => null)) ?? {};
  return addRowNote(event, await bankOrgId(event, body.orgId), id, body.note);
});
