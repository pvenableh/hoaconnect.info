/**
 * GET /api/org/money/export/payments.csv?orgId=&from=&to= — money received, one
 * line a payment, for typing or matching in QuickBooks, which has no payments
 * import (docs/spec-payment-options.md §6.6).
 */
import { cents } from "#core/shared/money/charge-corrections";
import { paymentsCsv } from "#core/shared/payments/csv-export";
import { METHOD_LABELS } from "#core/shared/receivables/record";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { dayRange, requireLedgerFiles } from "#core/server/utils/ledger-files";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = String(query.orgId ?? "");
  await requireLedgerFiles(event, orgId, "read");
  const { from, to } = dayRange(query);
  const { payments } = await readItemsBatch({
    payments: {
      collection: "payment_transactions",
      filter: { organization: { _eq: orgId }, status: { _eq: "succeeded" } },
      fields: [
        "amount", "date_created", "stripe_payment_method", "payment_request.title", "member.last_name", "member.units.unit_id.unit_number",
        ...(receivablesFieldsOn() ? ["method", "reference", "received_on"] : []),
      ],
      sort: ["date_created"],
      limit: -1,
    },
  });
  const csv = paymentsCsv(
    ((payments ?? []) as any[]).flatMap((p) => {
      const day = String(p.received_on ?? p.date_created ?? "").slice(0, 10);
      if (day < from || day > to) return [];
      const how = String(p.method ?? p.stripe_payment_method ?? "");
      return [{
        day,
        customer: String(p.member?.last_name ?? ""),
        unit: String(p.member?.units?.[0]?.unit_id?.unit_number ?? ""),
        cents: cents(p.amount),
        method: (METHOD_LABELS as Record<string, string>)[how] ?? how,
        reference: p.reference ?? null,
        appliedTo: String(p.payment_request?.title ?? ""),
      }];
    }),
  );
  setHeader(event, "Content-Type", "text/csv; charset=utf-8");
  setHeader(event, "Content-Disposition", `attachment; filename="payments-${from}-to-${to}.csv"`);
  setHeader(event, "Cache-Control", "private, no-store");
  return csv;
});
