/**
 * PUT /api/org/past-books/years/:year — what is kept on a past year:
 *
 *   { orgId, oldRecords: { text, covers } | null }    the old treasurer's records (§8.1); nothing else
 *   { orgId, openingFunds?, openingOwed?, overrides? } the first day's fund balances and owed, and a
 *                                                     home's owed total for a month (§6.1, §7.3, §7.4)
 *
 * Money in dollars; null clears. A body may carry both.
 * Who: admins, the Treasurer and the Secretary; then payments or funds; not a closed year.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { refusePast } from "#core/server/utils/past-books";
import { reportYear, saveOldRecords, saveYearInputs } from "#core/server/utils/past-report";

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const body = (await readBody(event)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  const inputs = ["openingFunds", "openingOwed", "overrides"].some((k) => body[k] !== undefined);
  if (body.oldRecords === undefined && !inputs) refusePast(400, "nothing_to_save", "Send the old records, or the year's first-day figures.");
  const answer: Record<string, unknown> = { year };
  if (body.oldRecords !== undefined) Object.assign(answer, await saveOldRecords(event, orgId, year, body.oldRecords));
  if (inputs) Object.assign(answer, await saveYearInputs(event, orgId, year, body));
  return answer;
});
