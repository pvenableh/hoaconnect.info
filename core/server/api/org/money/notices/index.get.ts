/**
 * GET /api/org/money/notices?orgId= — what members say is on its way, stale
 * first, then oldest (docs/spec-payment-options.md §5).
 */
import { isStale } from "#core/shared/payments/notices";
import { paymentContext } from "#core/server/utils/payment-settings";
import { noticeView, NOTICE_FIELDS } from "#core/server/utils/ways-to-pay";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  const ctx = await paymentContext(event, orgId, "read", {
    more: {
      notices: {
        collection: "payment_notices",
        filter: { organization: { _eq: orgId }, status: { _eq: "open" } },
        fields: [...NOTICE_FIELDS.filter((f) => f !== "member" && f !== "unit"), "member.id", "member.first_name", "member.last_name", "unit.id", "unit.unit_number"],
        sort: ["sent_on", "date_created"],
        limit: 500,
      },
    },
  });
  const today = new Date().toISOString().slice(0, 10);
  const notices = (ctx.read.notices ?? []).map((n: any) => ({
    ...noticeView(n),
    memberId: n.member?.id ? String(n.member.id) : null,
    name: [n.member?.first_name, n.member?.last_name].filter(Boolean).join(" ") || null,
    unit: n.unit?.unit_number ?? null,
    // The desk's Find It confirms this home on the bank row it finds (W.4).
    unitId: n.unit?.id ? String(n.unit.id) : null,
    stale: isStale({ sent_on: String(n.sent_on), status: n.status }, today),
  }));
  return { notices: [...notices.filter((n) => n.stale), ...notices.filter((n) => !n.stale)], canMatch: ctx.access.match };
});
