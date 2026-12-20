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
import type { MoneyPdfDoc } from "#core/shared/reporting/receipt-pdf";
import { drawMoneyDoc, finishMoneyDoc } from "../../shared/documents/money-doc";
import type { DocumentBrand } from "../../shared/documents/letterhead";

/**
 * The whole document on `pdf`, drawn as the server draws its money PDFs
 * (`core/shared/documents/money-doc.ts`), so a statement saved here and one
 * the server emails look the same.
 */
export function drawReportDoc(pdf: jsPDF, autoTable: typeof AutoTable, doc: ReportDoc | MoneyPdfDoc, brand: DocumentBrand): void {
  // A document's own footer words stand; the platform sentence is the line on the last page.
  const footer = doc.footer && !/HOA Connect/i.test(doc.footer) ? doc.footer : "";
  const money: MoneyPdfDoc = { ...doc, kind: doc.kind ?? "", footer };
  drawMoneyDoc(pdf, autoTable, money, brand);
  finishMoneyDoc(pdf, brand, money, 1, pdf.getNumberOfPages());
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
