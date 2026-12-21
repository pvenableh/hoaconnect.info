/**
 * CSV out (docs/spec-payment-options.md §6.6): QuickBooks Online's invoice
 * import layout, and the payments as a list for typing or matching. Pure.
 */
import { csvCell } from "../export/csv";
import { fromCents } from "../money/charge-corrections";

export const INVOICES_PER_FILE = 100;
export const INVOICE_HEADERS = ["InvoiceNo", "Customer", "InvoiceDate", "DueDate", "Item", "ItemDescription", "ItemAmount"];
export const PAYMENT_HEADERS = ["Date", "Customer", "Unit", "Amount", "Method", "Reference", "AppliedTo"];

/** A cell a spreadsheet would read as a formula is prefixed; amounts we format are not. */
export const safeCell = (v: unknown): string => {
  const s = v == null ? "" : String(v);
  return csvCell(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
};
const line = (cells: unknown[], amountAt: number) => cells.map((c, i) => (i === amountAt ? csvCell(c) : safeCell(c))).join(",");

const usDay = (d: string | null | undefined) => {
  const m = String(d ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : "";
};
const amount = (cents: number) => fromCents(cents).toFixed(2);

export interface ExportCharge {
  id: string;
  title: string;
  requestType: string | null;
  status: string;
  cents: number;
  createdOn: string | null;
  dueOn: string | null;
  customer: string;
}

const item = (type: string | null) =>
  type === "late_fee" ? "Late fee" : type === "assessment" ? "Special assessment" : type === "dues" || type === "monthly_dues" ? "Dues" : "Other";

export const invoiceNo = (chargeId: string) => `HC-${chargeId.replace(/[^0-9a-f]/gi, "").slice(0, 12)}`;

/** One CSV per 100 invoices, Intuit's limit; canceled and withdrawn charges are left out. */
export function invoicesCsv(charges: readonly ExportCharge[]): string[] {
  const kept = charges.filter((c) => !["canceled", "cancelled", "withdrawn", "draft"].includes(c.status) && c.cents > 0);
  const files: string[] = [];
  for (let i = 0; i < kept.length; i += INVOICES_PER_FILE) {
    const rows = kept.slice(i, i + INVOICES_PER_FILE).map((c) =>
      line([invoiceNo(c.id), c.customer, usDay(c.createdOn), usDay(c.dueOn ?? c.createdOn), item(c.requestType), c.title, amount(c.cents)], 6),
    );
    files.push([INVOICE_HEADERS.join(","), ...rows].join("\n"));
  }
  return files;
}

export interface ExportPayment {
  day: string;
  customer: string;
  unit: string;
  cents: number;
  method: string;
  reference: string | null;
  appliedTo: string;
}

export function paymentsCsv(payments: readonly ExportPayment[]): string {
  const rows = payments.map((p) => line([usDay(p.day), p.customer, p.unit, amount(p.cents), p.method, p.reference ?? "", p.appliedTo], 3));
  return [PAYMENT_HEADERS.join(","), ...rows].join("\n");
}

export const INVOICES_README = `Importing these invoices into QuickBooks Online

1. In QuickBooks, choose the gear, then Import data, then Invoices.
2. Import the files one at a time, in number order. Each holds at most 100 invoices.
3. Match the columns to the ones with the same names.
4. Check that dates are read as month/day/year.

QuickBooks has no payments import. Use the payments file to type or match payments.
`;
