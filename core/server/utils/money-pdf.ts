/**
 * Draw a receipt or a year-end statement on the server
 * (docs/spec-payments-owner.md §5.3, §5.4), in the look of `register-pdf.ts`:
 * vector text, letter portrait, the page number on every page. jsPDF is
 * imported lazily, so only these routes pay for it. Amounts and days arrive
 * already in words; the built-in font has no U+2212 minus or arrows.
 */
import type { H3Event } from "h3";
import type { jsPDF as JsPdf } from "jspdf";
import type { MoneyPdfDoc } from "#core/shared/reporting/receipt-pdf";
import { drawPayBlock, payBlockWidth } from "#core/shared/reporting/pay-block";

/** The launch letter (spec-pay-link §8.3) draws the same block, larger. */
export { drawPayBlock, payBlockFor, type PayBlock } from "#core/shared/reporting/pay-block";

const INK: [number, number, number] = [17, 24, 39];
const MUTED: [number, number, number] = [107, 114, 128];
const RULE: [number, number, number] = [229, 231, 235];

/**
 * A document that lays itself out (the launch letter, 5.3a): it draws from the
 * top of a fresh page, may add its own pages, and gets no footer.
 */
export interface DrawnPdfDoc {
  draw: (pdf: JsPdf) => void;
}

/** Several docs make one PDF: each starts a new page and numbers its own pages. */
export async function renderMoneyPdf(input: MoneyPdfDoc | DrawnPdfDoc | Array<MoneyPdfDoc | DrawnPdfDoc>): Promise<Buffer> {
  const docs = Array.isArray(input) ? input : [input];
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = 48;
  const width = pageW - margin * 2;
  let y = margin;
  // Where each doc's pages begin, and its footer.
  const groups: Array<{ first: number; footer: string | null }> = [];

  const text = (value: string, size: number, color: typeof INK, bold = false, gap = 6, max = width) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(...color);
    const rows = pdf.splitTextToSize(value, max) as string[];
    if (y + rows.length * (size + 3) > pageH - 48) {
      pdf.addPage();
      y = margin;
    }
    pdf.text(rows, margin, y);
    y += rows.length * (size + 3) + gap;
  };

  for (const [index, doc] of docs.entries()) {
    if (index) pdf.addPage();
    y = margin;
    if ("draw" in doc) {
      groups.push({ first: pdf.getNumberOfPages(), footer: null });
      doc.draw(pdf);
      continue;
    }
    groups.push({ first: pdf.getNumberOfPages(), footer: doc.footer });

    // The pay block sits top right; the heading wraps beside it.
    let headW = width;
    let blockBottom = 0;
    if (doc.payBlock) {
      const blockW = payBlockWidth();
      const top = margin - 14;
      blockBottom = top + drawPayBlock(pdf, doc.payBlock, pageW - margin - blockW, top) + 14;
      headW = width - blockW - 16;
    }
    if (doc.notice) text(doc.notice, 10, INK, true, 6, headW);
    text(doc.title, 18, INK, true, 2, headW);
    text(doc.subtitle, 10, MUTED, false, 8, headW);
    y = Math.max(y, blockBottom);

    if (doc.kpis.length) {
      const colW = width / doc.kpis.length;
      doc.kpis.forEach((k, i) => {
        pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
        pdf.text(k.label.toUpperCase(), margin + i * colW, y);
        pdf.setFont("helvetica", "bold").setFontSize(13).setTextColor(...INK);
        pdf.text(k.value, margin + i * colW, y + 16);
      });
      y += 34;
    }
    pdf.setDrawColor(...RULE).line(margin, y, pageW - margin, y);
    y += 22;

    for (const t of doc.tables) {
      // A section with nothing to say and no words for that is left out.
      if (!t.body.length && !t.emptyText) continue;
      if (y > pageH - 120) {
        pdf.addPage();
        y = margin;
      }
      if (t.title) text(t.title, 12, INK, true, 0);
      if (!t.body.length) {
        text(t.emptyText, 10, MUTED, false, 16);
        continue;
      }
      const columnStyles: Record<number, { halign: "right" }> = {};
      for (const c of t.numeric) columnStyles[c] = { halign: "right" };
      autoTable(pdf, {
        startY: y - 6,
        margin: { left: margin, right: margin, bottom: 48 },
        head: t.head.length ? [t.head] : undefined,
        body: t.body,
        foot: t.foot ? [t.foot] : undefined,
        theme: "plain",
        styles: { font: "helvetica", fontSize: 9, cellPadding: 4, textColor: INK, overflow: "linebreak", valign: "top" },
        headStyles: { fontStyle: "bold", textColor: MUTED, lineWidth: { bottom: 0.5 }, lineColor: RULE },
        bodyStyles: { lineWidth: { bottom: 0.25 }, lineColor: RULE },
        footStyles: { fontStyle: "bold", lineWidth: { top: 0.5 }, lineColor: RULE },
        columnStyles,
        // Money columns: the head and foot line up with their figures.
        didParseCell: (d) => {
          if (t.numeric.includes(d.column.index)) d.cell.styles.halign = "right";
        },
        showFoot: "lastPage",
      });
      y = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y) + 30;
    }

    for (const note of doc.notes ?? []) text(note, 10, INK);
  }

  const pages = pdf.getNumberOfPages();
  groups.forEach((group, i) => {
    const last = (groups[i + 1]?.first ?? pages + 1) - 1;
    if (group.footer == null) return;
    for (let p = group.first; p <= last; p += 1) {
      pdf.setPage(p);
      pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
      pdf.text(group.footer, margin, pageH - 24);
      pdf.text(`Page ${p - group.first + 1} of ${last - group.first + 1}`, pageW - margin, pageH - 24, { align: "right" });
    }
  });
  return Buffer.from(pdf.output("arraybuffer"));
}

/** Answer a drawn PDF, shown in the browser, kept by nobody between. */
export function sendPdf(event: H3Event, pdf: Buffer, filename: string): Buffer {
  setHeader(event, "Content-Type", "application/pdf");
  setHeader(event, "Content-Disposition", `inline; filename="${filename}"`);
  setHeader(event, "Cache-Control", "private, no-store");
  return pdf;
}
