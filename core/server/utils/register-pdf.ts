/**
 * Draw the register's PDF (`registerPdfDoc`, core/shared/responsibilities/views.ts)
 * on the server, landscape, on the community's letterhead
 * (docs/plan-branded-documents.md §3.1): the letterhead with "Register" at the
 * top right and no address, a running head on later pages, the table per
 * category, and a footer with the as-of words and the page count. jsPDF is
 * imported lazily, so only the export route pays for it.
 */
import type { RegisterPdfDoc } from "#core/shared/responsibilities/views";
import {
  drawFooter,
  drawLetterhead,
  drawRunningHead,
  INK,
  MARGIN,
  MUTED,
  pageOf,
  pdfText,
  TOP_NEXT,
  type DocumentBrand,
} from "#core/shared/documents/letterhead";

const RULE: [number, number, number] = [229, 231, 235];
const KIND = "Register";
/** Room under the table for the footer: its rule sits 44 pt above the page's foot. */
const FOOT = 64;

export async function renderRegisterPdf(doc: RegisterPdfDoc, brand: DocumentBrand): Promise<Buffer> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const pdf = new jsPDF({ unit: "pt", format: "letter", orientation: "landscape", compress: true });
  const { w, h } = pageOf(pdf);
  const width = w - MARGIN * 2;
  const limit = h - FOOT;
  let y = drawLetterhead(pdf, brand, { kind: KIND, showAddress: false, top: MARGIN });

  pdf.setFont("helvetica", "bold").setFontSize(18).setTextColor(...INK);
  pdf.text(pdfText(doc.title), MARGIN, y);
  y += 18;
  pdf.setFont("helvetica", "normal").setFontSize(11).setTextColor(...MUTED);
  pdf.text(pdfText(doc.subtitle), MARGIN, y);
  y += 14;
  pdf.setDrawColor(...RULE).line(MARGIN, y, MARGIN + width, y);
  y += 22;

  for (const section of doc.sections) {
    if (y > limit - 110) {
      pdf.addPage();
      y = TOP_NEXT;
    }
    pdf.setFont("helvetica", "bold").setFontSize(12).setTextColor(...INK);
    pdf.text(pdfText(section.title), MARGIN, y);
    y += 8;
    if (!section.body.length) {
      pdf.setFont("helvetica", "normal").setFontSize(10).setTextColor(...MUTED);
      pdf.text("No jobs listed.", MARGIN, y + 14);
      y += 36;
      continue;
    }
    autoTable(pdf, {
      startY: y,
      margin: { top: TOP_NEXT, left: MARGIN, right: MARGIN, bottom: FOOT },
      head: [doc.head.map(pdfText)],
      body: section.body.map((row) => row.map(pdfText)),
      theme: "plain",
      styles: { font: "helvetica", fontSize: 9, cellPadding: 4, textColor: INK, overflow: "linebreak", valign: "top" },
      headStyles: { fontStyle: "bold", textColor: MUTED, lineWidth: { bottom: 0.5 }, lineColor: RULE },
      bodyStyles: { lineWidth: { bottom: 0.25 }, lineColor: RULE },
      columnStyles: { 0: { cellWidth: 230 }, 1: { cellWidth: 220 }, 2: { cellWidth: 70 }, 3: { cellWidth: 110 } },
    });
    y = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y) + 26;
  }

  // Later pages carry the running head; every page carries the footer with the as-of words.
  const pages = pdf.getNumberOfPages();
  const footText = `${doc.subtitle} · ${doc.footer}`;
  for (let p = 1; p <= pages; p += 1) {
    pdf.setPage(p);
    if (p > 1) drawRunningHead(pdf, brand, KIND);
    drawFooter(pdf, brand, KIND, p, pages, { text: footText });
  }

  return Buffer.from(pdf.output("arraybuffer"));
}
