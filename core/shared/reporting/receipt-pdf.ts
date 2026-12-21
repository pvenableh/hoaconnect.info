// One payment's receipt as a PDF document model (docs/spec-payments-owner.md
// §5.3). Pure, like `statement-pdf.ts`: the server hands it what was paid and
// `renderMoneyPdf` draws it.

import type { WaysBlock } from "../documents/ways-block";
import { fromCents } from "../money/charge-corrections";
import { TEST_MODE_NOTICE } from "../billing/stripe-mode";
import { reportSlug, type ReportDoc } from "./report-pdf";

export interface ReceiptLine {
  unit?: string | null;
  what: string;
  fund: string;
  cents: number;
}

export interface ReceiptInput {
  /** For the file name; the letterhead carries it on the page. */
  orgName?: string | null;
  transactionId: string;
  /** The day it was paid, or sent (a bank payment still clearing). */
  date: string;
  pending?: boolean;
  paidBy: string;
  /** The owner, when their representative paid. */
  forName?: string | null;
  method: string;
  /** What the money went to, without the fee. */
  lines: ReceiptLine[];
  feeCents: number;
  totalCents: number;
  /** Held credit that paid part of the same charges that day. */
  creditCents?: number;
  refundedCents?: number;
  testMode?: boolean;
  currency: (v: number) => string;
  fdate: (d: string) => string;
}

export interface MoneyPdfDoc extends ReportDoc {
  /** "Receipt", "Statement": on the letterhead, the running head and the footer. */
  kind: string;
  /** The community's address on the letterhead: for documents that go to a household. */
  showAddress?: boolean;
  /** Lines under the tables. */
  notes?: string[];
  /** A band at the top: test mode. */
  notice?: string | null;
  /** "Ways to pay", after the balance (spec-payment-options §8). */
  ways?: WaysBlock;
}

export const receiptNumber = (transactionId: string) => `R-${transactionId.replace(/-/g, "").slice(0, 8).toUpperCase()}`;

export function buildReceiptDoc(i: ReceiptInput): MoneyPdfDoc {
  const money = (c: number) => i.currency(fromCents(c));
  const units = i.lines.some((l) => l.unit);
  const row = (unit: string, what: string, fund: string, amount: string) => (units ? [unit, what, fund, amount] : [what, fund, amount]);
  const body = i.lines.map((l) => row(l.unit ?? "", l.what, l.fund, money(l.cents)));
  if (i.feeCents > 0) body.push(row("", "Processing fee", "", money(i.feeCents)));

  const notes: string[] = [];
  if (i.pending) notes.push("On its way — not yet received.");
  if (i.creditCents) notes.push(`Covered by your credit ${money(i.creditCents)}`);
  if (i.refundedCents) notes.push(`Refunded ${money(i.refundedCents)} of this payment.`);

  return {
    kind: "Receipt",
    showAddress: true,
    title: `Receipt ${receiptNumber(i.transactionId)}`,
    subtitle: "",
    notice: i.testMode ? TEST_MODE_NOTICE : null,
    kpis: [],
    tables: [
      {
        title: "",
        head: [],
        body: [
          [i.pending ? "Date sent" : "Date paid", i.fdate(i.date)],
          ["Paid by", i.forName ? `${i.paidBy} for ${i.forName}` : i.paidBy],
          ["Method", i.method || "Not recorded"],
        ],
        numeric: [],
        emptyText: "",
      },
      {
        title: i.pending ? "What it pays" : "What was paid",
        head: row("Unit", "What", "Fund", "Amount"),
        body,
        foot: row("", "Total", "", money(i.totalCents)),
        numeric: [units ? 3 : 2],
        emptyText: "Nothing listed.",
      },
    ],
    notes,
    footer: "",
    filename: `receipt-${reportSlug(i.orgName)}-${i.date.slice(0, 10)}.pdf`,
  };
}
