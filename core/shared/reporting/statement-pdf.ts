// An account statement as a PDF document model (docs/spec-receivables.md §5,
// Decided 9). Pure, like `report-pdf.ts`: the page hands it `buildStatement`'s
// output and gets back the same `ReportDoc` the financial report uses, which
// `useReportPdf` draws in the browser. One table per fund when more than one
// fund appears, then a summary of what is owed and the credit held.

import { fromCents } from "../money/charge-corrections";
import type { Statement, StatementLine } from "../receivables/statement";
import { reportSlug, type ReportDoc, type ReportTable } from "./report-pdf";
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

export function buildStatementDoc(i: StatementDocInput): ReportDoc {
  const s = i.statement;
  const money = (c: number) => i.currency(fromCents(c));
  const fundName = (id: string) => i.fundNames.get(id) ?? id;
  const owedCents = s.byFund.reduce((t, f) => t + f.owedCents, 0);

  const kpis = [
    { label: "Opening balance", value: money(s.opening) },
    { label: "Owed", value: money(owedCents) },
    { label: "Credit", value: money(s.creditCents) },
    { label: "Balance", value: money(s.closing) },
  ];

  // A fee line leaves the balance alone: its Amount cell is blank in Activity (the label names the fee) and shows the fee in the fees table.
  const row = (l: StatementLine, balanceCents: number, showFee = false) => [i.fdate(l.date), typeOf(l), l.label, l.status === "on_its_way" ? "" : l.kind === "fee" ? (showFee ? money(l.feeCents ?? 0) : "") : money(l.amountCents), money(balanceCents)];
  const head = ["Date", "Type", "Description", "Amount", "Balance"];
  const tables: ReportTable[] = [];

  if (s.byFund.length > 1) {
    for (const f of s.byFund) {
      let bal = f.openingCents;
      const body = [
        ...(f.openingCents ? [["", "", "Opening balance", "", money(f.openingCents)]] : []),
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
      body: [["", "", "Opening balance", "", money(s.opening)], ...s.lines.map((l) => row(l, l.balanceCents))],
      foot: ["Balance", "", "", "", money(s.closing)],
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
    foot: ["Balance", "", "", "", money(s.closing)],
    numeric: [1, 2, 3, 4],
    emptyText: "Nothing owed.",
  });

  const day = (i.to || i.generatedAt || "").slice(0, 10);
  const subtitle = [i.subject, i.periodLabel, i.generatedAt ? `generated ${i.fdate(i.generatedAt)}` : null].filter(Boolean).join(" · ");
  return {
    title: `${i.orgName || "Community"} — Statement${i.testMode ? " (test mode)" : ""}`,
    subtitle: i.testMode ? `${TEST_MODE_NOTICE} ${subtitle}` : subtitle,
    kpis,
    tables,
    footer: "Generated by HOA Connect from the community's payment records.",
    filename: `${reportSlug(i.orgName)}-statement-${reportSlug(i.subject)}${day ? `-${day}` : ""}.pdf`,
  };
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
export function buildYearEndDoc(i: StatementDocInput & { year: number; paid: YearPaid }): ReportDoc {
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
    title: `${i.orgName || "Community"} — ${i.year} Year-End Statement${i.testMode ? " (test mode)" : ""}`,
    filename: `${reportSlug(i.orgName)}-year-end-${i.year}.pdf`,
  };
}
