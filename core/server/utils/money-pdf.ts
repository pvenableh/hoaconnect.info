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
import {
  brandAccent, drawFooter, drawLetterhead, drawRunningHead, pdfText, tintOf,
  INK, MARGIN, MUTED, PAGE_H, RIGHT, TOP_NEXT, WIDTH,
  type DocumentBrand, type Rgb,
} from "#core/shared/documents/letterhead";

/** The launch letter (spec-pay-link §8.3) draws the same block, larger. */
export { drawPayBlock, payBlockFor, type PayBlock } from "#core/shared/reporting/pay-block";

/** Content stops above the footer's rule. */
const BOTTOM = PAGE_H - 56;
/** A kind wider than this would run into a long name beside it, so it goes under the rule. */
const KIND_MAX_W = 100;

/**
 * A document that lays itself out (the launch letter, 5.3a): it draws from the
 * top of a fresh page, may add its own pages, and gets no footer.
 */
export interface DrawnPdfDoc {
  draw: (pdf: JsPdf) => void;
}

type PdfInput = MoneyPdfDoc | DrawnPdfDoc;

/**
 * Several docs make one PDF: each starts a new page and numbers its own pages.
 * A money document goes on the community's letterhead, so it needs the brand.
 */
export async function renderMoneyPdf(input: DrawnPdfDoc | DrawnPdfDoc[]): Promise<Buffer>;
export async function renderMoneyPdf(input: PdfInput | PdfInput[], brand: DocumentBrand): Promise<Buffer>;
export async function renderMoneyPdf(input: PdfInput | PdfInput[], brand?: DocumentBrand): Promise<Buffer> {
  const docs = Array.isArray(input) ? input : [input];
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true });
  const community = { ...brand!, name: brand?.name || "Community" };
  const accent = brand ? brandAccent(brand) : INK;
  const rule = tintOf(accent, 0.35);
  let y = MARGIN;
  // Where each doc's pages begin; a drawn one has no `doc`, so no head or foot.
  const groups: Array<{ first: number; doc: MoneyPdfDoc | null }> = [];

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

  for (const [index, doc] of docs.entries()) {
    if (index) pdf.addPage();
    if ("draw" in doc) {
      groups.push({ first: pdf.getNumberOfPages(), doc: null });
      doc.draw(pdf);
      continue;
    }
    groups.push({ first: pdf.getNumberOfPages(), doc });

    const kind = doc.kind.toUpperCase();
    pdf.setFont("helvetica", "bold").setFontSize(12);
    // With a pay block the kind moves under the rule, so the two never collide.
    const kindBelow = !!doc.payBlock || pdf.getTextWidth(kind) > KIND_MAX_W;
    y = drawLetterhead(pdf, community, { kind: kindBelow ? null : kind, showAddress: !!doc.showAddress, top: MARGIN });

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
    if (kindBelow) text(kind, 12, accent, true, 10, headW);
    if (doc.notice) text(doc.notice, 10, INK, true, 6, headW);
    text(doc.title, 18, INK, true, 2, headW);
    if (doc.subtitle) text(doc.subtitle, 10, MUTED, false, 8, headW);
    else y += 8;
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
        head: t.head.length ? [t.head] : undefined,
        body: t.body,
        foot: t.foot ? [t.foot] : undefined,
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

    for (const note of doc.notes ?? []) text(note, 10, INK);
  }

  const pages = pdf.getNumberOfPages();
  groups.forEach((group, i) => {
    const last = (groups[i + 1]?.first ?? pages + 1) - 1;
    const { doc } = group;
    if (!doc) return;
    for (let p = group.first; p <= last; p += 1) {
      pdf.setPage(p);
      if (p > group.first) drawRunningHead(pdf, community, doc.kind);
      drawFooter(pdf, community, doc.kind, p - group.first + 1, last - group.first + 1, { text: doc.footer || undefined, platformLine: true });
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
