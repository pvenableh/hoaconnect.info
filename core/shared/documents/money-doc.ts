/**
 * A money document on the community's letterhead (docs/plan-branded-documents.md
 * §4): receipts, statements, the year summary, the financial report. One
 * drawing for the server (`renderMoneyPdf`) and the browser (`useReportPdf`),
 * so a statement downloaded from the page and one emailed by the server look
 * the same. jsPDF and jspdf-autotable are handed in: each side loads its own.
 */
import type { jsPDF } from "jspdf";
import type { autoTable as AutoTable } from "jspdf-autotable";
import type { MoneyPdfDoc } from "../reporting/receipt-pdf";
import { drawPayBlock, payBlockWidth } from "../reporting/pay-block";
import { drawWaysBlock } from "./ways-block";
import {
  brandAccent, drawFooter, drawLetterhead, drawRunningHead, kindFits, pdfText, tintOf,
  INK, MARGIN, MUTED, PAGE_H, RIGHT, TOP_NEXT, WIDTH,
  type DocumentBrand, type Rgb,
} from "./letterhead";

/** Content stops above the footer's rule. */
const BOTTOM = PAGE_H - 56;
/** The title already says the kind ("Statement" under STATEMENT): the label would only repeat it. */
const titleSays = (title: string, kind: string) => title.toUpperCase().includes(kind);

/**
 * Draw one document from the top of the current page; it may add pages.
 * The heads and feet come after, from `finishMoneyDoc`, once its pages are known.
 */
export function drawMoneyDoc(pdf: jsPDF, autoTable: typeof AutoTable, doc: MoneyPdfDoc, brand: DocumentBrand): void {
  const accent = brandAccent(brand);
  const rule = tintOf(accent, 0.35);
  let y = MARGIN;

  const newPage = () => {
    pdf.addPage();
    y = TOP_NEXT;
  };
  const text = (value: string, size: number, color: Rgb, bold = false, gap = 6, max = WIDTH) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(...color);
    const rows = pdf.splitTextToSize(pdfText(value), max) as string[];
    if (y + rows.length * (size + 3) > BOTTOM) newPage();
    pdf.text(rows, MARGIN, y);
    y += rows.length * (size + 3) + gap;
  };

  const kind = doc.kind.toUpperCase();
  // Top right (plan §2), unless a pay block is there or the kind would cut the community's name short.
  const kindBelow = !!kind && (!!doc.payBlock || !kindFits(pdf, brand, kind));
  y = drawLetterhead(pdf, brand, { kind: kindBelow ? null : kind, showAddress: !!doc.showAddress, top: MARGIN });

  // The pay block sits top right under the rule; the heading wraps beside it.
  let headW = WIDTH;
  let blockBottom = 0;
  if (doc.payBlock) {
    const blockW = payBlockWidth();
    const top = y - 8;
    blockBottom = top + drawPayBlock(pdf, doc.payBlock, RIGHT - blockW, top) + 24;
    headW = WIDTH - blockW - 16;
  }
  y += 6;
  if (kindBelow && kind && !titleSays(doc.title, kind)) text(kind, 12, accent, true, 10, headW);
  if (doc.notice) text(doc.notice, 10, INK, true, 6, headW);
  text(doc.title, 18, INK, true, 2, headW);
  // No subtitle, no gap where it would be.
  if (doc.subtitle) text(doc.subtitle, 10, MUTED, false, 8, headW);
  y = Math.max(y, blockBottom);

  if (doc.kpis.length) {
    const colW = WIDTH / doc.kpis.length;
    doc.kpis.forEach((k, i) => {
      pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
      pdf.text(pdfText(k.label.toUpperCase()), MARGIN + i * colW, y);
      pdf.setFont("helvetica", "bold").setFontSize(13).setTextColor(...INK);
      pdf.text(pdfText(k.value), MARGIN + i * colW, y + 16);
    });
    y += 34;
  }
  pdf.setDrawColor(...rule).setLineWidth(0.5).line(MARGIN, y, RIGHT, y);
  y += 22;

  const cells = (row: string[]) => row.map(pdfText);
  for (const t of doc.tables) {
    // A section with nothing to say and no words for that is left out.
    if (!t.body.length && !t.emptyText) continue;
    if (y > PAGE_H - 120) newPage();
    if (t.title) text(t.title, 12, accent, true, 0);
    if (!t.body.length) {
      text(t.emptyText, 10, MUTED, false, 16);
      continue;
    }
    const columnStyles: Record<number, { halign: "right" }> = {};
    for (const c of t.numeric) columnStyles[c] = { halign: "right" };
    autoTable(pdf, {
      startY: y - 6,
      margin: { top: TOP_NEXT, left: MARGIN, right: MARGIN, bottom: PAGE_H - BOTTOM },
      head: t.head.length ? [cells(t.head)] : undefined,
      body: t.body.map(cells),
      foot: t.foot ? [cells(t.foot)] : undefined,
      theme: "plain",
      styles: { font: "helvetica", fontSize: 9, cellPadding: 4, textColor: INK, overflow: "linebreak", valign: "top" },
      headStyles: { fontStyle: "bold", textColor: MUTED, lineWidth: { bottom: 0.5 }, lineColor: rule },
      bodyStyles: { lineWidth: { bottom: 0.25 }, lineColor: rule },
      footStyles: { fontStyle: "bold", lineWidth: { top: 0.5 }, lineColor: rule },
      columnStyles,
      // Money columns: the head and foot line up with their figures.
      didParseCell: (d) => {
        if (t.numeric.includes(d.column.index)) d.cell.styles.halign = "right";
      },
      showFoot: "lastPage",
    });
    y = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y) + 30;
  }

  if (doc.ways) {
    y = drawWaysBlock(pdf, doc.ways, {
      x: MARGIN, y, width: WIDTH, accent, bottom: BOTTOM,
      newPage: () => { newPage(); return y; },
    });
  }

  for (const note of doc.notes ?? []) text(note, 10, INK);
}

/** The running head on the document's later pages and the footer on each, numbered first..last. */
export function finishMoneyDoc(pdf: jsPDF, brand: DocumentBrand, doc: MoneyPdfDoc, first: number, last: number): void {
  for (let p = first; p <= last; p += 1) {
    pdf.setPage(p);
    if (p > first) drawRunningHead(pdf, brand, doc.kind);
    drawFooter(pdf, brand, doc.kind, p - first + 1, last - first + 1, { text: doc.footer || undefined, platformLine: true });
  }
}
