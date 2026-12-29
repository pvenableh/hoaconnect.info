/**
 * DELETE /api/org/past-books/rows/:id/lines?orgId — clear a past row's lines
 * (docs/spec-past-books.md §4.1, §13). The row's home stays. A closed year,
 * or a row on or after the start, is refused.
 * Who: as labelling.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { clearRows } from "#core/server/utils/past-lines";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const q = getQuery(event);
  const orgId = await bankOrgId(event, q.orgId);
  const { cleared, rows } = await clearRows(event, orgId, [id]);
  const blank = (rowId: string) => ({ id: rowId, state: "unlabelled", lines: [] });
  return { row: blank(id), rows: rows.map(blank), cleared };
});
