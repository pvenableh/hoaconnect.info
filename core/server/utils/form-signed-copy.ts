/**
 * The signed copy of one signature, drawn on the server on the community's
 * letterhead (docs/plan-branded-documents.md §3.1): the logo or name at the
 * top, "Signed Copy" at the top right, the form, the signer and the audit trail,
 * then the footer. jsPDF is imported lazily so only this route pays for it.
 */
import { drawFooter, drawLetterhead, INK as LETTER_INK, MARGIN, MUTED, pdfText, WIDTH, type DocumentBrand } from "#core/shared/documents/letterhead";
import type { jsPDF } from "jspdf";

export interface SignedCopy {
  formTitle: string;
  description: string | null;
  memberName: string;
  signedName: string;
  signedAt: string;
  ip: string | null;
  userAgent: string | null;
}

const KIND = "Signed Copy";
const RULE: [number, number, number] = [229, 231, 235];

export async function renderSignedCopyPdf(c: SignedCopy, brand: DocumentBrand): Promise<Buffer> {
  const { jsPDF } = await import("jspdf");
  const pdf: jsPDF = new jsPDF({ unit: "pt", format: "letter", compress: true });
  let y = drawLetterhead(pdf, brand, { kind: KIND, showAddress: true, top: MARGIN });

  pdf.setFont("helvetica", "bold").setFontSize(18).setTextColor(...LETTER_INK);
  for (const line of pdf.splitTextToSize(pdfText(c.formTitle), WIDTH) as string[]) {
    pdf.text(line, MARGIN, y);
    y += 22;
  }
  pdf.setDrawColor(...RULE).line(MARGIN, y, MARGIN + WIDTH, y);
  y += 24;

  if (c.description) {
    pdf.setFont("helvetica", "normal").setFontSize(11).setTextColor(...LETTER_INK);
    const lines = pdf.splitTextToSize(pdfText(c.description), WIDTH) as string[];
    pdf.text(lines, MARGIN, y);
    y += lines.length * 14 + 18;
  }

  const row = (label: string, value: string) => {
    pdf.setFont("helvetica", "bold").setFontSize(9).setTextColor(...MUTED);
    pdf.text(label.toUpperCase(), MARGIN, y);
    y += 14;
    pdf.setFont("helvetica", "normal").setFontSize(12).setTextColor(...LETTER_INK);
    const lines = pdf.splitTextToSize(pdfText(value || "-"), WIDTH) as string[];
    pdf.text(lines, MARGIN, y);
    y += lines.length * 15 + 12;
  };
  row("Signed by (typed name)", c.signedName);
  if (c.memberName && c.memberName !== c.signedName) row("Member record", c.memberName);
  row("Signed at (UTC)", new Date(c.signedAt).toISOString().replace("T", " ").slice(0, 19));
  row("IP address", c.ip ?? "");
  row("Browser", c.userAgent ?? "");

  pdf.setFont("helvetica", "normal").setFontSize(9).setTextColor(...MUTED);
  pdf.text("The typed name, time, IP address and browser were recorded by the server when the form was signed.", MARGIN, y + 8, { maxWidth: WIDTH });

  drawFooter(pdf, brand, KIND, 1, 1);
  return Buffer.from(pdf.output("arraybuffer"));
}
