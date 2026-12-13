/**
 * The pay block on a PDF (docs/spec-pay-link.md §8.2, §8.3, D-122): a QR code
 * of the signed link, the short link to type, and the day it stops working.
 * Pure. The server renderer (`money-pdf.ts`) and the browser one
 * (`useReportPdf`) both draw through `drawPayBlock`, so both draw one matrix,
 * as vector squares (no image).
 */
import { encode } from "uqr";
import { formatCalendarDay } from "../calendar-day";

export interface PayBlock {
  /** The signed URL, in the QR code only. */
  url: string;
  shortUrl: string;
  /** Printed form, `K7M2-QX9R-4T`. */
  code: string;
  /** The calendar day the link stops working. */
  expiresOn: string;
  /** Dark modules, `qr[row][column]`, with no quiet zone: the page around it is white. */
  qr: boolean[][];
  testMode?: boolean;
}

/** What `issuePayLinks` answers for one household. */
export interface PayBlockLink {
  url: string;
  shortUrl: string;
  code: string;
  expiresAt: string;
}

/** Error correction M: reliable at 96 pt in print for a link of this length (D-122). */
export const payQr = (url: string): boolean[][] => encode(url, { ecc: "M", border: 0 }).data;

export function payBlockFor(link: PayBlockLink, opts: { testMode?: boolean } = {}): PayBlock {
  return {
    url: link.url,
    shortUrl: link.shortUrl,
    code: link.code,
    expiresOn: link.expiresAt.slice(0, 10),
    qr: payQr(link.url),
    ...(opts.testMode ? { testMode: true } : {}),
  };
}

export const PAY_BLOCK_QR_PT = 96;
const GAP = 10;
/** The words beside the code, at the default size. */
const TEXT_W = 168;

export const payBlockWidth = (size: number = PAY_BLOCK_QR_PT): number => size + GAP + TEXT_W * (size / PAY_BLOCK_QR_PT);

/** The part of jsPDF the block draws with. */
export interface PayBlockPdf {
  setFillColor(r: number, g: number, b: number): unknown;
  setTextColor(r: number, g: number, b: number): unknown;
  setFont(family: string, style: string): unknown;
  setFontSize(size: number): unknown;
  rect(x: number, y: number, w: number, h: number, style: string): unknown;
  splitTextToSize(text: string, width: number): string[];
  text(text: string | string[], x: number, y: number): unknown;
}

/** Draw at `x`, `y` (the code's top left corner). Returns the height used. */
export function drawPayBlock(pdf: PayBlockPdf, block: PayBlock, x: number, y: number, size: number = PAY_BLOCK_QR_PT): number {
  const scale = size / PAY_BLOCK_QR_PT;
  const cell = size / block.qr.length;
  pdf.setFillColor(0, 0, 0);
  block.qr.forEach((row, r) => {
    // Each run of dark modules is one rectangle, so no hairlines show between them.
    for (let c = 0; c < row.length; c += 1) {
      if (!row[c]) continue;
      let end = c;
      while (row[end + 1]) end += 1;
      pdf.rect(x + c * cell, y + r * cell, (end - c + 1) * cell, cell, "F");
      c = end;
    }
  });

  const tx = x + size + GAP;
  const width = TEXT_W * scale;
  let ty = y + 11 * scale;
  const line = (value: string, points: number, bold: boolean, muted: boolean, after: number) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(points * scale);
    if (muted) pdf.setTextColor(107, 114, 128);
    else pdf.setTextColor(17, 24, 39);
    const rows = pdf.splitTextToSize(value, width);
    pdf.text(rows, tx, ty);
    ty += rows.length * (points + 2.5) * scale + after * scale;
  };
  line(block.testMode ? "Pay online (test)" : "Pay online", 11, true, false, 5);
  line("Scan with your phone's camera,", 8.5, false, true, 0);
  line("or go to", 8.5, false, true, 3);
  line(block.shortUrl.replace(/^https?:\/\//, ""), 8.5, true, false, 3);
  line(`Works until ${formatCalendarDay(block.expiresOn)}`, 8.5, false, true, 0);
  return Math.max(size, ty - y);
}
