/**
 * POST /api/org/past-books/rows/split-by-fund `{ orgId, rowIds }` — Split by
 * Fund (docs/spec-past-books.md §6.2, §13): each owner payment's fund lines
 * from the rates in force for the months it covers, at most 500 rows, in date
 * order. Writes nothing; the person confirms the answered lines through
 * `lines/bulk` in one request. Rows with no home, or money out, come back in
 * `skipped` with why.
 *
 * Who: as labelling.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { splitByFund } from "#core/server/utils/past-rate-routes";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  return splitByFund(event, orgId, body.rowIds);
});
