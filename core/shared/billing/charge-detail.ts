// One charge, as the resident who owes it reads it on /[slug]/payments/:id:
// the charge, the late fees it drew, the payments recorded against it, and,
// once it is paid, the receipt. Pure: the page reads the rows (one read, the
// Pay list's own scoping) and these decide what they say.
//
// A payment is a `payment_transactions` row linked by `payment_request`. Stripe
// payments carry the method and last four; an admin's "Mark paid" writes one
// with a `manual_<charge id>` intent id (core/server/api/org/payments/record.post.ts).
import { num } from "../home/glances";

export interface DetailPayment {
  id: string;
  amount?: number | string | null;
  status?: string | null;
  date_created?: string | null;
  stripe_payment_method?: string | null;
  last4?: string | null;
  stripe_payment_intent_id?: string | null;
  stripe_charge_id?: string | null;
  receipt_url?: string | null;
}

export interface DetailCharge {
  id: string;
  status?: string | null;
  request_type?: string | null;
  source_id?: string | null;
  amount?: number | string | null;
  paid_at?: string | null;
  waiver?: unknown;
  withdrawn_at?: string | null;
  transactions?: DetailPayment[] | string[] | null;
}

export interface ChargeReceipt {
  /** When it was paid: the charge's `paid_at`, else the last payment's date. */
  paidOn: string | null;
  amount: number;
  method: string;
  reference: string;
  /** Stripe's own receipt, when one exists. */
  receiptUrl: string | null;
}

const isManual = (p: DetailPayment) => String(p.stripe_payment_intent_id ?? "").startsWith("manual_");

/** How a payment was made, in words: "Card ending 4242", "Recorded by your community". */
export function paymentMethodLabel(p: DetailPayment): string {
  if (isManual(p)) return "Recorded by your community";
  const last4 = p.last4 ? ` ending ${p.last4}` : "";
  if (p.stripe_payment_method === "card") return `Card${last4}`;
  if (p.stripe_payment_method === "us_bank_account") return `Bank account${last4}`;
  return "Online payment";
}

/** The reference a resident quotes if they ask about it. */
export function paymentReference(p: DetailPayment): string {
  if (isManual(p)) return `HOA-${String(p.id).slice(0, 8).toUpperCase()}`;
  return p.stripe_charge_id || p.stripe_payment_intent_id || String(p.id);
}

const time = (d?: string | null) => {
  const t = Date.parse(d ?? "");
  return Number.isFinite(t) ? t : 0;
};

/** The payments that went through, oldest first. Expanded rows only: bare ids say nothing. */
export function succeededPayments(charge: Pick<DetailCharge, "transactions">): DetailPayment[] {
  return (charge.transactions ?? [])
    .filter((p): p is DetailPayment => !!p && typeof p === "object" && p.status === "succeeded")
    .sort((a, b) => time(a.date_created) - time(b.date_created));
}

/**
 * The receipt, for a paid charge only. A charge paid in parts names each
 * method once; one paid with no payment on file (paid with others in one
 * checkout, which links the payment to the first charge) reads "Not recorded".
 */
export function chargeReceipt(charge: DetailCharge): ChargeReceipt | null {
  if (charge.status !== "paid" || charge.withdrawn_at) return null;
  const payments = succeededPayments(charge);
  const last = payments[payments.length - 1];
  const paidTotal = payments.reduce((s, p) => s + num(p.amount), 0);
  const methods = [...new Set(payments.map(paymentMethodLabel))];
  return {
    paidOn: charge.paid_at ?? last?.date_created ?? null,
    amount: paidTotal > 0 ? paidTotal : num(charge.amount),
    method: methods.length ? methods.join(", ") : "Not recorded",
    reference: last ? paymentReference(last) : `HOA-${String(charge.id).slice(0, 8).toUpperCase()}`,
    receiptUrl: last?.receipt_url ?? null,
  };
}

/** A charge the board waived in full: canceled, with a waive approval on it. */
export const isWaived = (c: Pick<DetailCharge, "status" | "waiver">) => c.status === "canceled" && !!c.waiver;

/**
 * The read returns the charge and the late fees it drew in one list. Split
 * them: the charge by id, the fees by `source_id`, oldest first as entered.
 */
export function splitChargeAndFees<T extends DetailCharge>(rows: T[], id: string): { charge: T | null; lateFees: T[] } {
  const charge = rows.find((r) => String(r.id) === String(id)) ?? null;
  const lateFees = rows.filter(
    (r) => String(r.id) !== String(id) && r.request_type === "late_fee" && String(r.source_id ?? "") === String(id)
  );
  return { charge, lateFees };
}

/**
 * The Directus filter for one charge and its late fees, narrowed to the
 * resident's own rows in this community, as the Pay list is.
 */
export function chargeDetailFilter(orgId: string, memberId: string, id: string) {
  return {
    _and: [
      { organization: { _eq: orgId } },
      { member: { _eq: memberId } },
      { status: { _neq: "draft" } },
      { _or: [{ id: { _eq: id } }, { _and: [{ source_id: { _eq: id } }, { request_type: { _eq: "late_fee" } }] }] },
    ],
  };
}

type UnitRef = { unit_number?: string | null } | string | null | undefined;
interface MemberUnitRef {
  is_primary_unit?: boolean | null;
  end_date?: string | null;
  unit_id?: UnitRef;
}

const unitNumber = (u: UnitRef) => (u && typeof u === "object" ? u.unit_number || null : null);

/**
 * The home a charge belongs to: its own unit when the charge names one, else
 * the member's primary unit (most charges are billed to the household, with no
 * unit), else their only current one. Null when nothing says.
 */
export function chargeHome(charge: {
  unit?: UnitRef;
  member?: { units?: MemberUnitRef[] | string[] | null } | string | null;
}): string | null {
  const own = unitNumber(charge.unit);
  if (own) return `Unit ${own}`;
  const member = charge.member && typeof charge.member === "object" ? charge.member : null;
  const links = (member?.units ?? []).filter((l): l is MemberUnitRef => !!l && typeof l === "object" && !l.end_date);
  const pick = links.find((l) => l.is_primary_unit) ?? (links.length === 1 ? links[0] : undefined);
  const n = unitNumber(pick?.unit_id);
  return n ? `Unit ${n}` : null;
}
