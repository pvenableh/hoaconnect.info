// Draw a `ReportDoc` (core/shared/reporting/report-pdf.ts) to a PDF and save it,
// on the community's letterhead (docs/plan-branded-documents.md §4).
//
// jsPDF + jspdf-autotable are imported lazily inside `downloadReportPdf`, so
// neither reaches SSR or the initial bundle — the ~350 KB only loads when a
// board actually clicks "PDF". Vector text and tables (no html2canvas
// screenshot): the file is small, selectable, and prints crisply.

import type { jsPDF } from "jspdf";
import type { autoTable as AutoTable } from "jspdf-autotable";
import type { ReportDoc } from "#core/shared/reporting/report-pdf";
import { drawPayBlock, payBlockWidth } from "../../shared/reporting/pay-block";
import {
  brandAccent,
  drawFooter,
  drawLetterhead,
  drawRunningHead,
  pdfText,
  tintOf,
  INK,
  MARGIN,
  MUTED,
  PAGE_H,
  RIGHT,
  TOP_NEXT,
  WIDTH,
  type DocumentBrand,
} from "../../shared/documents/letterhead";

/** Room kept at the foot of a page for the footer and the platform line. */
const BOTTOM = 56;

/** The whole document on `pdf`: letterhead, content, then the heads and feet. */
export function drawReportDoc(pdf: jsPDF, autoTable: typeof AutoTable, doc: ReportDoc, brand: DocumentBrand): void {
  const accent = brandAccent(brand);
  const rule = tintOf(accent, 0.35);
  const kind = doc.kind ?? null;

  // The pay block sits top right under the rule, so the kind moves there too
  // and the two never collide; the heading wraps beside them.
  let y = drawLetterhead(pdf, brand, { kind: doc.payBlock ? null : kind, showAddress: true, top: MARGIN - 14 });
  let headW = WIDTH;
  let blockBottom = 0;
  if (doc.payBlock) {
    const blockW = payBlockWidth();
    let top = y - 8;
    if (kind) {
      pdf.setFont("helvetica", "bold").setFontSize(12).setTextColor(...accent);
      pdf.text(pdfText(kind), RIGHT, y + 2, { align: "right" });
      top = y + 14;
    }
    blockBottom = top + drawPayBlock(pdf, doc.payBlock, RIGHT - blockW, top) + 24;
    headW -= blockW + 16;
  }
  y += 10;
  pdf.setFont("helvetica", "bold").setFontSize(18).setTextColor(...INK);
  const titleRows = pdf.splitTextToSize(pdfText(doc.title), headW) as string[];
  pdf.text(titleRows, MARGIN, y);
  y += 18 + (titleRows.length - 1) * 21;
  pdf.setFont("helvetica", "normal").setFontSize(10).setTextColor(...MUTED);
  const subtitleRows = pdf.splitTextToSize(pdfText(doc.subtitle), headW) as string[];
  pdf.text(subtitleRows, MARGIN, y);
  y = Math.max(y + 24 + (subtitleRows.length - 1) * 12, blockBottom);

  // KPI row — evenly spaced label / value pairs.
  const colW = WIDTH / Math.max(doc.kpis.length, 1);
  doc.kpis.forEach((k, idx) => {
    const x = MARGIN + idx * colW;
    pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
    pdf.text(pdfText(k.label.toUpperCase()), x, y);
    pdf.setFont("helvetica", "bold").setFontSize(13).setTextColor(...INK);
    pdf.text(pdfText(k.value), x, y + 16);
  });
  y += 34;
  pdf.setDrawColor(...rule).setLineWidth(0.5).line(MARGIN, y, RIGHT, y);
  y += 20;

  const cells = (row: string[]) => row.map(pdfText);
  for (const t of doc.tables) {
    if (y > PAGE_H - 120) {
      pdf.addPage();
      y = TOP_NEXT;
    }
    pdf.setFont("helvetica", "bold").setFontSize(12).setTextColor(...accent);
    pdf.text(pdfText(t.title), MARGIN, y);
    y += 8;

    if (!t.body.length) {
      pdf.setFont("helvetica", "normal").setFontSize(10).setTextColor(...MUTED);
      pdf.text(pdfText(t.emptyText), MARGIN, y + 14);
      y += 36;
      continue;
    }

    const columnStyles: Record<number, { halign: "right" }> = {};
    for (const c of t.numeric) columnStyles[c] = { halign: "right" };
    autoTable(pdf, {
      startY: y,
      margin: { left: MARGIN, right: MARGIN, top: TOP_NEXT, bottom: BOTTOM },
      head: [cells(t.head)],
      body: t.body.map(cells),
      foot: t.foot ? [cells(t.foot)] : undefined,
      theme: "plain",
      styles: { font: "helvetica", fontSize: 9, cellPadding: 4, textColor: INK },
      headStyles: { fontStyle: "bold", textColor: MUTED, lineWidth: { bottom: 0.5 }, lineColor: rule },
      footStyles: { fontStyle: "bold", lineWidth: { top: 0.5 }, lineColor: rule },
      columnStyles,
      showFoot: "lastPage",
    });
    y = ((pdf as any).lastAutoTable?.finalY ?? y) + 28;
  }

  // A document's own footer words stand; the platform sentence is the line on the last page.
  const text = doc.footer && !/HOA Connect/i.test(doc.footer) ? doc.footer : undefined;
  const pages = pdf.getNumberOfPages();
  for (let p = 1; p <= pages; p += 1) {
    pdf.setPage(p);
    if (p > 1) drawRunningHead(pdf, brand, kind);
    drawFooter(pdf, brand, kind, p, pages, { text, platformLine: true });
  }
}

export function useReportPdf() {
  const busy = ref(false);

  /** `brand` may still be on its way (`useDocumentBrand().read()`): the button stays busy meanwhile. */
  async function downloadReportPdf(doc: ReportDoc, brand: DocumentBrand | Promise<DocumentBrand>): Promise<void> {
    if (!import.meta.client || busy.value) return;
    busy.value = true;
    try {
      const [{ jsPDF }, { autoTable }, of] = await Promise.all([import("jspdf"), import("jspdf-autotable"), brand]);
      const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true });
      drawReportDoc(pdf, autoTable, doc, of);
      pdf.save(doc.filename);
    } finally {
      busy.value = false;
    }
  }

  return { busy, downloadReportPdf };
}
