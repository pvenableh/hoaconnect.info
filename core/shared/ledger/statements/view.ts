/**
 * The statements as words and tables: the figures in dollars for the screen, and
 * one PDF document (drawn by core/shared/documents/money-doc.ts through
 * `useReportPdf`). Pure.
 */
import type { MoneyPdfDoc } from "../../reporting/receipt-pdf";
import type { ReportTable } from "../../reporting/report-pdf";
import { NOT_LEGAL_ADVICE, RECORDS_MARK, type Cell, type Statement } from "./common";

/** Cents as dollars with cents; negatives with a minus sign. */
export function centsText(cents: number): string {
  const s = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(cents) / 100);
  return cents < 0 ? `−${s}` : s;
}

export function cellText(cell: Cell | undefined, text = false): string {
  if (cell == null) return "";
  if (text || typeof cell === "string") return String(cell);
  return centsText(cell);
}

/** One statement as a table: the line's name, then one column per column. */
export function statementTable(s: Statement): ReportTable {
  return {
    title: s.title,
    head: ["", ...s.columns.map((c) => c.label)],
    body: s.rows.map((r) => [r.label, ...s.columns.map((c) => cellText(r.cells[c.id], c.text))]),
    numeric: s.columns.map((c, i) => (c.text ? -1 : i + 1)).filter((i) => i > 0),
    emptyText: "Nothing for this year.",
  };
}

export interface StatementsDocInput {
  orgName?: string | null;
  yearLabel: string;
  /** "Tier: <name> (<citation>)", from the rules row; null when no row covers the community. */
  tierLine: string | null;
  /** The no-rules cover line, when there is one. */
  cover: string | null;
  /** The no-reserves wording from its rules row, when there is one. */
  noReservesText?: string | null;
  statements: readonly Statement[];
}

export function statementsDoc(i: StatementsDocInput): MoneyPdfDoc {
  const notes: string[] = [];
  if (i.noReservesText) notes.push(`${i.noReservesText.toUpperCase()} ${NOT_LEGAL_ADVICE}`);
  for (const s of i.statements) for (const n of s.notes) if (n !== i.noReservesText) notes.push(`${s.title}: ${n}`);
  return {
    kind: "Statements",
    title: `Statements for ${i.yearLabel}`,
    subtitle: [i.orgName, RECORDS_MARK].filter(Boolean).join(" · "),
    notice: i.cover ?? (i.tierLine ? `${i.tierLine} ${NOT_LEGAL_ADVICE}` : null),
    kpis: [],
    // Each statement carries the mark under its title.
    tables: i.statements.map((s) => ({ ...statementTable(s), title: `${s.title} — ${s.mark}` })),
    notes,
    footer: RECORDS_MARK,
    filename: `statements-${i.yearLabel.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}.pdf`,
  };
}
