/** Directus rows to `buildStatement`'s shapes, for the readers that share them. Pure. */
import type { AllocRow, StatementCharge } from "../receivables/statement";

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? ((v as { id?: unknown }).id == null ? null : String((v as { id: unknown }).id)) : String(v) || null;

/** A `payment_requests` row. */
export function statementChargeOf(c: any, memberId: string): StatementCharge {
  return {
    id: String(c.id),
    title: c.title ?? null,
    amount: c.amount,
    fundId: idOf(c.fund),
    dueDate: c.due_date ?? null,
    createdAt: c.date_created ?? null,
    status: c.status ?? null,
    memberId,
    unitId: idOf(c.unit),
    amountPaid: c.amount_paid,
    paidAt: c.paid_at ?? null,
    requestType: c.request_type ?? null,
    description: c.description ?? null,
    source: c.source ?? null,
    sourceId: c.source_id ?? null,
  };
}

/** A `payment_allocations` row. */
export function allocRowOf(a: any): AllocRow {
  return {
    kind: a.kind,
    chargeId: idOf(a.payment_request),
    fundId: idOf(a.fund),
    amount: a.amount,
    date: String(a.date ?? "").slice(0, 10),
    transactionId: idOf(a.transaction),
    refundRef: a.refund_ref ?? null,
  };
}
