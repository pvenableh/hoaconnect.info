/**
 * GET /api/org/money/handoff/board.pdf?orgId= — "Decisions for the board"
 * (docs/spec-guides.md §5). Admins and board seats.
 */
import { boardSheet } from "#core/shared/guides/handoff";
import { paymentOptionsOf } from "#core/shared/payments/options";
import { paymentRulesOf } from "#core/shared/payments/florida";
import { handoffContext, sendHandoff } from "#core/server/utils/handoff";

const num = (v: unknown) => (v == null ? null : Number(v));

export default defineEventHandler(async (event) => {
  const { role, org, funds, date, setup, chosen } = await handoffContext(event);
  if (!role.hats.admin && !role.hats.board) throw createError({ statusCode: 403, message: "Board or admin access required" });
  const doc = boardSheet({
    community: String(org.name ?? ""),
    date,
    setup,
    chosen,
    options: paymentOptionsOf(org),
    feePayer: org.convenience_fee_payer ?? null,
    funds: funds.map((f) => ({ name: String(f.name ?? ""), account: f.pay_to ? String((f.pay_to as { id?: unknown }).id ?? f.pay_to) : null })),
    lateFee: { enabled: org.late_fee_enabled === true, kind: org.late_fee_kind ?? null, amount: num(org.late_fee_amount), percent: num(org.late_fee_percent) },
    interest: { enabled: org.interest_enabled === true, rate: num(org.interest_rate) },
    startDate: org.books_start_date ? String(org.books_start_date).slice(0, 10) : null,
    law: paymentRulesOf(org).law,
  });
  return sendHandoff(event, doc, org);
});
