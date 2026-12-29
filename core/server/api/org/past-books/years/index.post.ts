/**
 * POST /api/org/past-books/years — { orgId, year } — start a fiscal year in
 * Past Years from bank statements (docs/spec-past-books.md §8.4, §13).
 *
 * `year` is the fiscal year, numbered by the year it ends in (P9). It must
 * have months before the books' start. A year has one source: refused (409)
 * when it is a reference-ledger year, or when the board typed monthly totals
 * for it (FD.6, `typed_totals`); FD.6 refuses the other way round. Making a
 * year that is already a statements year answers it (`already: true`).
 *
 * Who: admins, the Treasurer and the Secretary (`records:keep`); then payments or funds, the
 * QuickBooks lock, the demo's read only.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { pastBooksGate } from "#core/server/utils/past-books";
import { createPastYears } from "#core/server/utils/past-lines";
import { yearSpecs } from "#core/server/utils/past-year-rules";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  const year = Number(body.year);
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Starting a past year", { write: true, specs: yearSpecs(orgId) });
  const already = (read.years ?? []).some((y) => Number(y.year) === year);
  const made = (await createPastYears(orgId, viewer.userId, [year], read)).get(year)!;
  return { year: { id: String(made.id), year, source: made.source ?? "statements", state: made.state ?? "working" }, already };
});
