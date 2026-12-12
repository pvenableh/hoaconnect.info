/**
 * POST /api/org/money/statements/send — `{ orgId, memberIds (≤ 500), from, to }`
 * (docs/spec-payments-desk.md §5.5, D-26): one email per household with its
 * statement for the period attached as a PDF.
 *
 * An admin, a board seat (money:enter) or a manager with `billing`; the
 * payments module. Nothing about money is written. At most
 * STATEMENTS_PER_REQUEST go out in one request; the rest come back as
 * `remaining`, and the sheet asks again until none are left, so no send
 * outlives its function.
 *
 *   → { sent, failed, skipped: { noEmail, notFound }, remaining: memberIds }
 */
import { sendBrandedTransactionalEmail } from "#core/server/utils/transactional-email";
import { inGroups, periodStatementDoc, statementRequest, uniqueIds } from "#core/server/utils/period-statements";
import { renderMoneyPdf } from "#core/server/utils/money-pdf";
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";
import { formatCalendarDay } from "#core/shared/calendar-day";

export const STATEMENTS_PER_REQUEST = 50;

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const read = await readItemsBatch({ members: orgMembersSpec(orgId) });
  await requireReceivablesRecordFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  await requireModule(event, orgId, "payments");

  const asked = uniqueIds(body.memberIds, 500);
  const now = asked.slice(0, STATEMENTS_PER_REQUEST);
  const { period, households, unknown } = await statementRequest(orgId, now, body.from, body.to);
  const reachable = households.filter((h) => h.email);
  const today = todayDay();
  const words = `${formatCalendarDay(period.from)} to ${formatCalendarDay(period.to)}`;

  const results = await inGroups(reachable, 5, async (h) => {
    try {
      const doc = await periodStatementDoc(orgId, h.memberId, period, today);
      const pdf = await renderMoneyPdf(doc);
      return await sendBrandedTransactionalEmail({
        organizationId: orgId,
        recipientUserIds: [],
        recipientAddresses: [{ email: h.email!, first_name: h.firstName }],
        subject: `Your statement: ${words}`,
        heading: "Your account statement",
        bodyHtml: `<p>Your statement for ${words} is attached.</p>`,
        cta: { label: "View my account", path: "/payments" },
        essential: true,
        attachments: [{ content: pdf.toString("base64"), filename: doc.filename, type: "application/pdf", disposition: "attachment" }],
      });
    } catch (e) {
      console.warn("[statements/send] failed", h.memberId, (e as Error).message);
      return 0;
    }
  });
  const sent = results.filter((n) => n > 0).length;

  return {
    sent,
    failed: results.length - sent,
    skipped: { noEmail: households.length - reachable.length, notFound: unknown },
    remaining: asked.slice(STATEMENTS_PER_REQUEST),
  };
});
