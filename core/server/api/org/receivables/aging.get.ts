/**
 * GET /api/org/receivables/aging?orgId=&fundId=&by=member|unit&asOf=&format=csv
 * — what is owed, aged by days past due, one table per fund (agingByFund; a
 * charge with no fund is Operating), by household or by unit
 * (docs/spec-receivables.md §4). Receivables read, then the module check.
 * `fundId` narrows to one fund; `format=csv` answers the same rows as a file
 * (toCsv). Owner-visible nothing: board, admin and `billing` managers only.
 *
 * One Directus request (readItemsBatch): the shared specs and every open
 * charge of the community.
 */
import { agingByFund, agingUnitKey, toCsv } from "#core/shared/reporting/ledger";
import { readBatchWithLead } from "#core/server/utils/quickbooks";

export default defineEventHandler(async (event) => {
  const { orgId } = await receivablesOrgId(event);
  const q = getQuery(event);
  const by = queryText(q.by) ?? "member";
  if (by !== "member" && by !== "unit") throw createError({ statusCode: 400, message: "by must be member or unit." });
  const fundId = queryId(q.fundId, "fundId");
  const asOf = queryDay(q.asOf, "asOf") ?? todayDay();
  const csv = queryText(q.format) === "csv";

  const { read, lead } = await readBatchWithLead<string>(readItemsBatch<string>, {
    ...receivablesSpecs(orgId),
    charges: {
      collection: "payment_requests",
      fields: CHARGE_FIELDS,
      filter: { organization: { _eq: orgId }, status: { _in: [...OPEN_CHARGE_STATUSES] } },
      limit: -1,
    },
  }, orgId);
  await receivablesViewer(event, orgId, read);

  const funds = fundContext(read.funds ?? []);
  const key = (r: any) => (by === "unit" ? agingUnitKey(r) : { id: idOf(r.member) ?? "none", name: memberName(r.member) });
  const tables = agingByFund(read.charges as any[], asOf, key, funds.operatingId, { leads: lead })
    .filter((t) => !fundId || t.fundId === fundId)
    .map((t) => ({ fundId: t.fundId, fundName: funds.nameOf(t.fundId), report: t.report }));

  if (!csv) return { by, asOf, fundId, funds: tables };

  const rows = tables.flatMap((t) =>
    t.report.rows.map((r) => [t.fundName, r.memberName, r.current, r.d1_30, r.d31_60, r.d61_90, r.d90_plus, r.outstanding, r.oldestDueDate ?? ""])
  );
  setHeader(event, "Content-Type", "text/csv; charset=utf-8");
  setHeader(event, "Content-Disposition", `attachment; filename="aging-by-${by}-${asOf}.csv"`);
  setHeader(event, "Cache-Control", "private, no-store");
  return toCsv(["Fund", by === "unit" ? "Home" : "Household", "Current", "1-30", "31-60", "61-90", "90+", "Outstanding", "Oldest due"], rows);
});
