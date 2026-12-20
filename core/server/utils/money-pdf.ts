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
import { drawMoneyDoc, finishMoneyDoc } from "#core/shared/documents/money-doc";
import type { DocumentBrand } from "#core/shared/documents/letterhead";

/** The launch letter (spec-pay-link §8.3) draws the same block, larger. */
export { drawPayBlock, payBlockFor, type PayBlock } from "#core/shared/reporting/pay-block";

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
  // Where each doc's pages begin; a drawn one has no `doc`, so no head or foot.
  const groups: Array<{ first: number; doc: MoneyPdfDoc | null }> = [];

  for (const [index, doc] of docs.entries()) {
    if (index) pdf.addPage();
    groups.push({ first: pdf.getNumberOfPages(), doc: "draw" in doc ? null : doc });
    if ("draw" in doc) doc.draw(pdf);
    else drawMoneyDoc(pdf, autoTable, doc, community);
  }

  const pages = pdf.getNumberOfPages();
  groups.forEach((group, i) => {
    if (group.doc) finishMoneyDoc(pdf, community, group.doc, group.first, (groups[i + 1]?.first ?? pages + 1) - 1);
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
