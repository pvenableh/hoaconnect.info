/**
 * "Ways to pay" on a PDF (docs/spec-payment-options.md §8): the lines of
 * `waysLines`, with the community's Zelle code at 25 mm when the caller has it.
 * One drawing for the server and the browser; jsPDF is handed in.
 */
import type { jsPDF } from "jspdf";
import { waysLines, type WaysToPay } from "../payments/ways";
import { INK, pdfText, type Rgb } from "./letterhead";

/** 25 mm in points. */
export const WAYS_QR_PT = 71;

export interface WaysBlock {
  ways: WaysToPay;
  /** Pay-to account id → a PNG data URL. */
  qr?: Record<string, string>;
}

export interface WaysBlockPlace {
  x: number;
  y: number;
  width: number;
  accent: Rgb;
  /** Where content stops, and what starts the next page and says its first y. */
  bottom: number;
  newPage: () => number;
}

/** Draw it from `y`; the answer is where the next thing starts. Nothing to say draws nothing. */
export function drawWaysBlock(pdf: jsPDF, block: WaysBlock, at: WaysBlockPlace): number {
  const lines = waysLines(block.ways);
  if (!lines.length) return at.y;
  let { y } = at;
  const room = (height: number) => {
    if (y + height > at.bottom) y = at.newPage();
  };
  const write = (value: string, size: number, color: Rgb, bold: boolean, indent = 0) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(...color);
    for (const row of pdf.splitTextToSize(pdfText(value), at.width - indent) as string[]) {
      room(size + 3);
      pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(...color);
      pdf.text(row, at.x + indent, y);
      y += size + 3;
    }
  };
  room(48);
  write("Ways to pay", 12, at.accent, true);
  y += 2;
  for (const line of lines) write(line.trim(), 9, INK, false, line.startsWith("  ") ? 10 : 0);
  for (const g of block.ways.groups) {
    const data = block.qr?.[g.payToId];
    if (!data || !g.sends.some((s) => s.method === "zelle" && s.qr)) continue;
    room(WAYS_QR_PT + 18);
    pdf.addImage(data, "PNG", at.x, y, WAYS_QR_PT, WAYS_QR_PT);
    y += WAYS_QR_PT + 10;
    write(`Zelle code for ${g.sends.find((s) => s.method === "zelle")!.name || "the community"}. The address is above.`, 8, INK, false);
  }
  return y + 16;
}
