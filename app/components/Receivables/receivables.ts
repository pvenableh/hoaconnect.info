/**
 * Shapes and small helpers the Receivables components share
 * (docs/spec-receivables.md §4, §6). The shapes are what the routes under
 * /api/org/receivables answer; money is dollars on the wire and cents inside.
 */
import { formatCalendarDay } from "#core/shared/calendar-day";
import { METHOD_LABELS, OFFLINE_METHODS, type OfflineMethod, type PaymentMethod } from "#core/shared/receivables/record";

export { METHOD_LABELS, OFFLINE_METHODS };
export type { OfflineMethod, PaymentMethod };

export interface OpenCharge {
  id: string;
  title: string | null;
  status: string | null;
  requestType: string | null;
  /** "quickbooks" on a charge mirrored from QuickBooks; null or another value is the app's own. */
  source?: string | null;
  amount: number;
  amountPaid: number;
  remainingCents: number;
  dueDate: string | null;
  /** Tie-break and part, as the apply order reads them. */
  createdAt?: string | null;
  part?: string | null;
  memberId: string | null;
  memberName: string | null;
  unitId: string | null;
  unitNumber: string | null;
  fundId: string;
  fundName: string;
}

export interface OpenResponse {
  /** For a unit: the household its charges bill (the responsible owner). */
  billingMemberId?: string | null;
  memberId: string | null;
  unit: { id: string; unitNumber: string | null } | null;
  members: Array<{ id: string; name: string }>;
  charges: OpenCharge[];
  /** The homes each household can pay for (§17.2). */
  homes?: Array<{ memberId: string; unitId: string; label: string }>;
  credit: Array<{ memberId: string; memberName: string; cents: number }>;
  creditCents: number;
  applyOrder: "due_date_then_type" | "due_date_only" | "fees_last";
}

export interface PaymentLine {
  id: string;
  kind: "payment" | "credit" | "credit_applied" | "refund";
  chargeId: string | null;
  fundId: string;
  fundName: string;
  amount: number;
  date: string | null;
}

export interface PaymentRow {
  id: string;
  status: string | null;
  amount: number;
  method: PaymentMethod;
  offline: boolean;
  reference: string | null;
  receivedOn: string | null;
  notes: string | null;
  memberId: string | null;
  memberName: string | null;
  /** Money nobody has named yet (spec-payments-desk §18.1). */
  unidentified?: boolean;
  /** Reversed because the bank returned it. */
  returned?: boolean;
  deposit: { id: string; status: string | null; reference: string | null; depositDate: string | null } | null;
  allocations: PaymentLine[];
}

export interface DepositRow {
  id: string;
  status: "open" | "closed" | "void";
  depositDate: string | null;
  reference: string | null;
  notes: string | null;
  closedAt: string | null;
  dateCreated: string | null;
  count: number;
  total: number;
  bankTotal: number | null;
  difference: number | null;
}

export const money = (v: number | null | undefined) => (v ?? 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
export const centsMoney = (c: number) => money(c / 100);
export const fdate = (d?: string | null) => formatCalendarDay(d ?? null);

/** The server's message from a failed `$fetch`. */
export const errorOf = (e: unknown): string => {
  const x = e as { data?: { message?: string; statusMessage?: string }; statusMessage?: string; message?: string };
  return x?.data?.message || x?.data?.statusMessage || x?.statusMessage || x?.message || "That didn't work.";
};

/** True for the 409 deposits answer before the schema is applied. */
export const depositsUnavailable = (e: unknown): boolean => (e as { statusCode?: number; status?: number })?.statusCode === 409 || (e as { status?: number })?.status === 409;

/** Today as the recorder's calendar day. */
export const todayKey = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** "Check 1042" or "Cash" for a payment row. */
export const paidWith = (p: Pick<PaymentRow, "method" | "reference">): string => {
  const how = METHOD_LABELS[p.method] ?? "Payment";
  return p.reference ? `${how} ${p.reference}` : how;
};

/** Dollars typed in a field to whole cents; null when it is not a positive amount with at most two decimals. */
export function dollarsToCents(v: unknown): number | null {
  const s = String(v ?? "").trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const c = Math.round(Number(s) * 100);
  return c > 0 ? c : null;
}

/** Who a payment is from, as a list row says it. */
export const payerName = (p: Pick<PaymentRow, "memberName" | "unidentified">): string =>
  p.unidentified ? "Not known yet" : p.memberName || "Household";
