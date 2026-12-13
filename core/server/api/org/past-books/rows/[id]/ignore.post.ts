/**
 * POST /api/org/past-books/rows/:id/ignore — { orgId, note } — "Not ours"
 * (docs/spec-past-books.md §4.2, §13): the whole row as one `not_ours` line
 * with the person's note. It is a kind of line, not the feed's `ignored`
 * match: the row stays in the year's rows and counts as labelled.
 * Who: as labelling.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { labelRows } from "#core/server/utils/past-lines";
import { refusePast } from "#core/server/utils/past-books";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (!note) refusePast(400, "needs_note", "Say why this row is not the community's.");
  const res = await labelRows(event, orgId, [{ rowId: id, whole: { kind: "not_ours", note } }]);
  return { row: res.rows[0] };
});
