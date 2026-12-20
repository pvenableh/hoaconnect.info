/**
 * GET /api/org/money/statements/batch.pdf?orgId=&from=&to=&memberIds=a,b —
 * one PDF, each household's statement starting its own page (spec-payments-desk
 * §5.5). The same people as the send route; at most STATEMENTS_PER_PDF, so the
 * address stays within what a server accepts.
 */
import { addPayBlocks, inGroups, periodStatement, statementRequest, uniqueIds } from "#core/server/utils/period-statements";
import { documentBrand } from "#core/server/utils/document-brand";
import { renderMoneyPdf, sendPdf } from "#core/server/utils/money-pdf";
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";

export const STATEMENTS_PER_PDF = 200;

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const read = await readItemsBatch({ members: orgMembersSpec(orgId) });
  await requireReceivablesRecordFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  await requireModule(event, orgId, "payments");

  const { period, households, org } = await statementRequest(orgId, uniqueIds(q.memberIds, STATEMENTS_PER_PDF), q.from, q.to);
  if (!households.length) throw createError({ statusCode: 404, message: "No household found." });
  const today = todayDay();
  const statements = await inGroups(households, 5, async (h) => ({ memberId: h.memberId, ...(await periodStatement(orgId, h.memberId, period, today)) }));
  await addPayBlocks(orgId, statements);
  const docs = statements.map((s) => s.doc);
  const name = docs.length === 1 ? docs[0]!.filename : `statements-${period.from}-to-${period.to}.pdf`;
  return sendPdf(event, await renderMoneyPdf(docs, await documentBrand(org)), name);
});
