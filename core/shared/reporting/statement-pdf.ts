// An account statement as a PDF document model (docs/spec-receivables.md §5,
// Decided 9). Pure, like `report-pdf.ts`: the page hands it `buildStatement`'s
// output and gets back the same `ReportDoc` the financial report uses, which
// `useReportPdf` draws in the browser. One table per fund when more than one
// fund appears, then a summary of what is owed and the credit held.

import type { WaysToPay } from "../payments/ways";
import { fromCents } from "../money/charge-corrections";
import { balanceLineLabels, type OwnerBalance } from "../money/owner-balance";
import type { Statement, StatementLine } from "../receivables/statement";
import { reportSlug, type ReportTable } from "./report-pdf";
import type { MoneyPdfDoc } from "./receipt-pdf";
import { TEST_MODE_NOTICE } from "../billing/stripe-mode";

export interface StatementDocInput {
  orgName?: string | null;
  /** Whose statement: "Unit 4B" or the household's name. */
  subject: string;
  statement: Statement;
  /** Fund id → name; an id not in the map shows as itself. */
  fundNames: Map<string, string>;
  /** Dollars → "$1,234.00", as the financial report takes it. */
  currency: (v?: number | null) => string;
  fdate: (d?: string | null) => string;
  /** "Jan 1 – Dec 31, 2026", for the subtitle. */
  periodLabel?: string | null;
  /** The day the period ends, for the file name. */
  to?: string | null;
  generatedAt?: string | null;
  /** The community runs Stripe in test mode (spec-payments-exact §7): the page says so. */
  testMode?: boolean;
  /** The three balance lines (§5A): an owner's statement up to today. */
  balance?: OwnerBalance | null;
  /** A period that ended before today: the balance is that day's, and is said so. */
  past?: boolean;
  /** Where to send money, when something is owed. */
  ways?: WaysToPay | null;
}

const KIND_LABEL: Record<StatementLine["kind"], string> = {
  charge: "Charge",
  payment: "Payment",
  credit: "Credit",
  credit_applied: "Credit applied",
  refund: "Reversal",
  fee: "Processing fee",
  waived: "Waived",
};
/** A payment still clearing, or one the bank sent back, says so instead. */
const typeOf = (l: StatementLine) => (l.status === "on_its_way" ? "On its way" : l.status === "returned" ? "Returned" : KIND_LABEL[l.kind]);

export function buildStatementDoc(i: StatementDocInput): MoneyPdfDoc {
  const s = i.statement;
  const money = (c: number) => i.currency(fromCents(c));
  // Money held beyond what is owed reads as credit, never as a minus.
  const balanceOf = (c: number) => (c < 0 ? `${money(-c)} credit` : money(c));
  const balanceLabel = i.past && i.to ? `Balance on ${i.fdate(i.to)}` : "Balance";
  const fundName = (id: string) => i.fundNames.get(id) ?? id;
  const owedCents = s.byFund.reduce((t, f) => t + f.owedCents, 0);

  const kpis = [
    { label: "Opening balance", value: money(s.opening) },
    { label: "Owed", value: money(owedCents) },
    { label: "Credit", value: money(s.creditCents) },
    { label: balanceLabel, value: balanceOf(s.closing) },
  ];

  // A fee line leaves the balance alone: its Amount cell is blank in Activity (the label names the fee) and shows the fee in the fees table.
  const row = (l: StatementLine, balanceCents: number, showFee = false) => [i.fdate(l.date), typeOf(l), l.label, l.status === "on_its_way" ? "" : l.kind === "fee" ? (showFee ? money(l.feeCents ?? 0) : "") : money(l.amountCents), balanceOf(balanceCents)];
  const head = ["Date", "Type", "Description", "Amount", "Balance"];
  const tables: ReportTable[] = [];

  if (s.byFund.length > 1) {
    for (const f of s.byFund) {
      let bal = f.openingCents;
      const body = [
        ...(f.openingCents ? [["", "", "Opening balance", "", balanceOf(f.openingCents)]] : []),
        ...s.lines
          .filter((l) => l.chargeId != null && l.fundId === f.fundId)
          .map((l) => row(l, (bal += l.amountCents))),
      ];
      tables.push({
        title: fundName(f.fundId),
        head,
        body,
        foot: ["Owed", "", "", "", money(f.owedCents)],
        numeric: [3, 4],
        emptyText: "No activity in this period.",
      });
    }
    const creditLines = s.lines.filter((l) => l.chargeId == null && l.kind !== "fee" && l.status !== "on_its_way");
    if (creditLines.length || s.creditCents) {
      let held = s.creditCents + creditLines.reduce((t, l) => t + l.amountCents, 0);
      tables.push({
        title: "Credit",
        head: ["Date", "Type", "Description", "Amount", "Credit held"],
        body: creditLines.map((l) => row(l, (held -= l.amountCents))),
        foot: ["Credit held", "", "", "", money(s.creditCents)],
        numeric: [3, 4],
        emptyText: "No credit activity in this period.",
      });
    }
    const onTheirWay = s.lines.filter((l) => l.status === "on_its_way");
    if (onTheirWay.length) {
      tables.push({
        title: "Payments on their way",
        head: ["Date", "Type", "Description"],
        body: onTheirWay.map((l) => [i.fdate(l.date), typeOf(l), l.label]),
        numeric: [],
        emptyText: "None.",
      });
    }
    const feeLines = s.lines.filter((l) => l.kind === "fee");
    if (feeLines.length) {
      tables.push({
        title: "Processing fees",
        head: ["Date", "Type", "Description", "Fee", "Balance"],
        body: feeLines.map((l) => row(l, l.balanceCents, true)),
        foot: ["Paid in fees", "", "", money(feeLines.reduce((t, l) => t + (l.feeCents ?? 0), 0)), ""],
        numeric: [3, 4],
        emptyText: "No fees in this period.",
      });
    }
  } else {
    tables.push({
      title: "Activity",
      head,
      body: [["", "", "Opening balance", "", balanceOf(s.opening)], ...s.lines.map((l) => row(l, l.balanceCents))],
      foot: [balanceLabel, "", "", "", balanceOf(s.closing)],
      numeric: [3, 4],
      emptyText: "No activity in this period.",
    });
  }

  tables.push({
    title: "Summary",
    head: ["Fund", "Opening", "Charged", "Paid", "Owed"],
    body: [
      ...s.byFund.map((f) => [fundName(f.fundId), money(f.openingCents), money(f.chargedCents), money(f.paidCents), money(f.owedCents)]),
      ...(s.creditCents ? [["Credit held", "", "", "", money(-s.creditCents)]] : []),
    ],
    foot: [balanceLabel, "", "", "", balanceOf(s.closing)],
    numeric: [1, 2, 3, 4],
    emptyText: "Nothing owed.",
  });

  // The same three lines, in the same words, as the owner's screens.
  if (i.balance) {
    const words = balanceLineLabels(i.balance);
    const [left, ...rest] = [...words.lines].reverse();
    tables.push({
      title: "Your balance",
      head: ["", "Amount"],
      // jsPDF's built-in font has no U+2212 minus or em dash.
      body: [
        ...rest.reverse().map((l) => [l.label, l.value.replace("−", "-").replace("—", "-")]),
        ...words.notes.map((n) => [n.text, ""]),
      ],
      foot: [left!.label, left!.value.replace("—", "-")],
      numeric: [1],
      emptyText: "",
    });
  }

  const day = (i.to || i.generatedAt || "").slice(0, 10);
  const subtitle = [i.subject, i.periodLabel, i.generatedAt ? `generated ${i.fdate(i.generatedAt)}` : null].filter(Boolean).join(" · ");
  return {
    kind: "Statement",
    showAddress: true,
    title: `Statement${i.testMode ? " (test mode)" : ""}`,
    subtitle: i.testMode ? `${TEST_MODE_NOTICE} ${subtitle}` : subtitle,
    kpis,
    tables,
    footer: "",
    ...(i.ways && !i.ways.empty ? { ways: { ways: i.ways } } : {}),
    filename: `${reportSlug(i.orgName)}-statement-${reportSlug(i.subject)}${day ? `-${day}` : ""}.pdf`,
  };
}

/** A household's statement for a chosen period, as emailed or downloaded from the desk (§5.5). */
export function buildPeriodStatementDoc(i: StatementDocInput & { note?: string | null }): MoneyPdfDoc {
  const doc = buildStatementDoc(i);
  return i.note ? { ...doc, notes: [i.note] } : doc;
}

/** What `paidSummary` (core/shared/money/my-account.ts) answers. */
export interface YearPaid {
  byFund: Map<string, number>;
  heldCents: number;
  totalCents: number;
  feeCents: number;
  interestCents: number;
  collectionCents: number;
}

/**
 * The year-end statement (docs/spec-payments-owner.md §5.4): the year's
 * statement, then what was paid in the year, per fund and in all, with fees
 * (and interest and collection costs, when there are any) as their own totals.
 */
export function buildYearEndDoc(i: StatementDocInput & { year: number; paid: YearPaid }): MoneyPdfDoc {
  const doc = buildStatementDoc(i);
  const money = (c: number) => i.currency(fromCents(c));
  const p = i.paid;
  const extras: Array<[string, number]> = [
    ["Processing fees paid", p.feeCents],
    ...(p.interestCents ? [["Interest paid", p.interestCents] as [string, number]] : []),
    ...(p.collectionCents ? [["Collection costs paid", p.collectionCents] as [string, number]] : []),
  ];
  doc.tables.push({
    title: `Paid in ${i.year}`,
    head: ["Fund", "Paid"],
    body: [
      ...[...p.byFund].map(([id, c]) => [i.fundNames.get(id) ?? "Operating", money(c)]),
      ...(p.heldCents ? [["Held as credit", money(p.heldCents)]] : []),
    ],
    foot: ["Total paid", money(p.totalCents)],
    numeric: [1],
    emptyText: "Nothing was paid in this year.",
  });
  doc.tables.push({
    title: "Also paid",
    head: ["", "Amount"],
    // Interest and collection costs are inside the fund totals above; fees are not.
    body: extras.map(([label, c]) => [label, money(c)]),
    numeric: [1],
    emptyText: "",
  });
  return {
    ...doc,
    kind: "Year-End Statement",
    title: `${i.year} Year-End Statement${i.testMode ? " (test mode)" : ""}`,
    filename: `${reportSlug(i.orgName)}-year-end-${i.year}.pdf`,
  };
}
