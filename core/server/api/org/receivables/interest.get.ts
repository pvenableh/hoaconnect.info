/**
 * GET /api/org/receivables/interest?orgId=&memberId=&on=YYYY-MM-DD — the
 * interest a payment received on `on` would post first, for the Record payment
 * sheet (docs/spec-payments-desk.md §19.3, §19.7): the lines `record-offline`
 * will add, so the sheet says where the money goes before it is recorded.
 * Writes nothing. Each row's id is the line's posting key; the record route
 * reads it as the line it posts. Same gate as receivables/open.
 */
import { previewInterest, interestDay } from "#core/server/utils/interest-to-date";
import { rangeLabel } from "#core/shared/billing/interest";

export default defineEventHandler(async (event) => {
  const { orgId } = await receivablesOrgId(event);
  const q = getQuery(event);
  const memberId = queryId(q.memberId, "memberId");
  const on = queryText(q.on);
  if (!memberId) throw createError({ statusCode: 400, message: "Pass memberId." });
  if (!on || !/^\d{4}-\d{2}-\d{2}$/.test(on)) throw createError({ statusCode: 400, message: "Pass the day the money was received." });

  const read = await readItemsBatch<string>(receivablesSpecs(orgId));
  await receivablesViewer(event, orgId, read);
  if (!(read.members ?? []).some((m: any) => String(m.id) === memberId)) throw createError({ statusCode: 404, message: "No such member in this community." });

  const { drafts, inputs } = await previewInterest(orgId, memberId, on);
  const fundId = inputs?.operatingFundId ?? null;
  const day = interestDay(on);
  const now = Date.now();
  return {
    charges: drafts.map((d, i) => ({
      id: d.key,
      title: d.title,
      status: "active",
      requestType: "interest",
      source: "interest",
      amount: d.cents / 100,
      amountPaid: 0,
      remainingCents: d.cents,
      dueDate: day,
      // Posted in this order, after what is already owed.
      createdAt: new Date(now + i).toISOString(),
      part: null,
      memberId: d.member,
      memberName: null,
      unitId: d.unit,
      unitNumber: null,
      fundId,
      fundName: "Operating",
      note: rangeLabel(d.from, d.to),
    })),
  };
});
