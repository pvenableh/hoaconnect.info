/**
 * PUT /api/org/past-books/years/:year `{ orgId, oldRecords: { text, covers } | null }`
 * — keeps the old treasurer's records on the last year they cover, or takes
 * them off (docs/spec-past-books.md §8.1). It writes nothing else (§8.3).
 * PB.6a adds the rates' inputs here.
 *
 * Who: admins and the Treasurer; then payments or funds; not a closed year.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { refusePast } from "#core/server/utils/past-books";
import { reportYear, saveOldRecords } from "#core/server/utils/past-report";

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const body = (await readBody(event)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  if (body.oldRecords === undefined) refusePast(400, "nothing_to_save", "Send the old records, or null to take them off.");
  return saveOldRecords(event, orgId, year, body.oldRecords);
});
