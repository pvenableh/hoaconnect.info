/**
 * POST /api/org/money/statements/send — `{ orgId, memberIds (≤ 500), from, to, requestKey }`
 * (docs/spec-payments-desk.md §5.5, D-26): one email per household with its
 * statement for the period attached as a PDF.
 *
 * An admin, a board seat (money:enter) or a manager with `billing`; the
 * payments module. Nothing about money is written. At most
 * STATEMENTS_PER_REQUEST go out in one request; the rest come back as
 * `remaining`, and the sheet asks again until none are left, so no send
 * outlives its function.
 *
 * `requestKey` is the sheet's, made when it opens: each household's send is
 * claimed first (`statement_sends`, unique per key and household, 4.12), so a
 * double submit, a retry or two tabs send it one statement. A household
 * another request has sent is counted in `skipped.alreadySent`.
 *
 *   → { sent, failed, skipped: { noEmail, notFound, alreadySent }, remaining: memberIds }
 */
import { sendBrandedTransactionalEmail } from "#core/server/utils/transactional-email";
import { inGroups, periodStatementDoc, statementRequest, uniqueIds } from "#core/server/utils/period-statements";
import { renderMoneyPdf } from "#core/server/utils/money-pdf";
import { requireReceivablesRecordFrom } from "#core/server/utils/billing-access";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { claimStatementSend, settleStatementSend } from "#core/server/utils/statement-sends";

export const STATEMENTS_PER_REQUEST = 50;

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const read = await readItemsBatch({ members: orgMembersSpec(orgId) });
  await requireReceivablesRecordFrom(event, read.members ?? [], seatsOfMembers(read.members ?? [], orgId));
  await requireModule(event, orgId, "payments");
  const requestKey = typeof body.requestKey === "string" ? body.requestKey.trim() : "";
  if (requestKey.length < 8 || requestKey.length > 100) throw createError({ statusCode: 400, message: "requestKey is required" });

  const asked = uniqueIds(body.memberIds, 500);
  const now = asked.slice(0, STATEMENTS_PER_REQUEST);
  const { period, households, unknown } = await statementRequest(orgId, now, body.from, body.to);
  const reachable = households.filter((h) => h.email);
  const today = todayDay();
  const words = `${formatCalendarDay(period.from)} to ${formatCalendarDay(period.to)}`;

  const userId = ((session?.user ?? {}) as { id?: string }).id ?? null;
  let alreadySent = 0;
  const results = await inGroups(reachable, 5, async (h) => {
    const claim = await claimStatementSend({ orgId, requestKey, memberId: h.memberId, from: period.from, to: period.to, userId });
    if (!claim) {
      alreadySent += 1;
      return null;
    }
    let sent = 0;
    try {
      const doc = await periodStatementDoc(orgId, h.memberId, period, today);
      const pdf = await renderMoneyPdf(doc);
      sent = await sendBrandedTransactionalEmail({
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
    }
    await settleStatementSend(claim, sent > 0);
    return sent;
  });
  const tried = results.filter((n): n is number => n !== null);
  const sent = tried.filter((n) => n > 0).length;

  return {
    sent,
    failed: tried.length - sent,
    skipped: { noEmail: households.length - reachable.length, notFound: unknown, alreadySent },
    remaining: asked.slice(STATEMENTS_PER_REQUEST),
  };
});
