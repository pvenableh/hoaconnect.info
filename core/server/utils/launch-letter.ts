/**
 * The launch letter (package 5.3a, spec-payments-onboarding §4.3): one US
 * Letter page per household in the community's name, with what they owe and the
 * pay block at 144 pt. The address sits where a #10 double-window envelope
 * shows it. Laid out on `renderMoneyPdf` as drawn documents; a long list runs
 * onto a second page.
 */
import type { jsPDF } from "jspdf";
import { drawPayBlock, type PayBlock } from "#core/shared/reporting/pay-block";
import { BILLS_COMING_DUE, launchBill, type LaunchHousehold, type LaunchRow } from "#core/shared/money/launch-kit";
import { renderMoneyPdf, type DrawnPdfDoc } from "./money-pdf";

type Rgb = [number, number, number];
const INK: Rgb = [17, 24, 39];
const MUTED: Rgb = [107, 114, 128];

export const LETTER_QR_PT = 144;
const MARGIN = 54;
const PAGE_W = 612;
const PAGE_H = 792;
const RIGHT = PAGE_W - MARGIN;
const WIDTH = RIGHT - MARGIN;
/** The window: 0.875" from the left, 2" from the top, 4" × 1". */
const WINDOW = { x: 63, y: 144, w: 288 };

export interface LetterContext {
  community: string;
  communityAddress: string[];
  /** PNG bytes of the community's logo, when it has one. */
  logo: Uint8Array | null;
  accent: string | null;
  /** The day on the letter, in words. */
  date: string;
  intro: string;
  signOff: string;
  feeWords: string;
  /** "Mail a check to …, with your unit number on it." */
  checkWords: string;
  /** Where to go when the link has stopped working. */
  paymentsUrl: string;
  questions: string | null;
}

export interface LetterPage {
  household: LaunchHousehold;
  block: PayBlock | null;
}

/** The standard PDF fonts have no en or em dash and no U+2212 minus. */
export const pdfText = (s: string): string => s.replace(/[‒-―−]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

export function accentRgb(hex: string | null): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
  if (!m) return INK;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** A PNG's own size, so the logo keeps its shape. */
export function pngSize(bytes: Uint8Array): { w: number; h: number } | null {
  if (bytes.length < 24 || bytes[1] !== 0x50 || bytes[2] !== 0x4e) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const w = view.getUint32(16);
  const h = view.getUint32(20);
  return w && h ? { w, h } : null;
}

function drawLetter(pdf: jsPDF, ctx: LetterContext, page: LetterPage): void {
  const accent = accentRgb(ctx.accent);
  const { household: h, block } = page;
  const bill = launchBill(h);
  let y = MARGIN;

  const font = (size: number, color: Rgb = INK, bold = false) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(...color);
  };
  const split = (value: string, max: number) => pdf.splitTextToSize(pdfText(value), max) as string[];
  const ensure = (height: number) => {
    if (y + height <= PAGE_H - 24) return;
    pdf.addPage();
    y = MARGIN;
  };
  /** Wrapped text from `y`, moving `y` down. */
  const write = (value: string, size: number, opts: { color?: Rgb; bold?: boolean; after?: number; x?: number; max?: number } = {}) => {
    const x = opts.x ?? MARGIN;
    font(size, opts.color ?? INK, opts.bold);
    for (const line of split(value, opts.max ?? RIGHT - x)) {
      ensure(size + 2.5);
      font(size, opts.color ?? INK, opts.bold);
      pdf.text(line, x, y + size);
      y += size + 2.5;
    }
    y += opts.after ?? 0;
  };
  const amountRow = (row: LaunchRow, size: number, bold = false) => {
    font(size, INK, bold);
    const lines = split(row.text, WIDTH - 90);
    ensure(lines.length * (size + 2.5) + 2);
    font(size, INK, bold);
    pdf.text(lines, MARGIN, y + size);
    pdf.text(pdfText(row.amount), RIGHT, y + size, { align: "right" });
    y += lines.length * (size + 2.5) + 1;
  };
  const rule = (color: Rgb, width = 0.75) => {
    pdf.setDrawColor(...color).setLineWidth(width).line(MARGIN, y, RIGHT, y);
    y += 6;
  };

  // The community: logo, name, address.
  let headX = MARGIN;
  const size = ctx.logo ? pngSize(ctx.logo) : null;
  if (ctx.logo && size) {
    const scale = Math.min(56 / size.w, 56 / size.h);
    pdf.addImage(ctx.logo, "PNG", MARGIN, MARGIN - 6, size.w * scale, size.h * scale, "launch-logo", "FAST");
    headX = MARGIN + size.w * scale + 12;
  }
  write(ctx.community, 14, { color: accent, bold: true, x: headX, after: 1 });
  for (const line of ctx.communityAddress) write(line, 9, { color: MUTED, x: headX });
  y = Math.max(y, MARGIN + 56) + 4;
  rule(accent, 1.5);

  // The window: who it goes to.
  y = WINDOW.y;
  write(h.names, 11, { x: WINDOW.x, max: WINDOW.w, bold: true });
  for (const line of h.address) write(line, 10.5, { x: WINDOW.x, max: WINDOW.w });

  y = Math.max(y + 12, 216);
  write(ctx.date, 10, { color: MUTED, after: 8 });
  write(`Dear ${h.greeting},`, 10.5, { after: 6 });
  for (const paragraph of ctx.intro.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) {
    write(paragraph, 10, { after: 6 });
  }

  // What is owed, and the first bill.
  if (bill.nothingWords) write(bill.nothingWords, 11, { bold: true, after: 4 });
  for (const home of bill.homes) {
    if (!home.rows.length) continue;
    ensure(28);
    write(home.label, 10.5, { color: accent, bold: true, after: 1 });
    for (const row of home.rows) amountRow(row, 10);
    y += 3;
  }
  if (bill.owedToday) amountRow({ text: "Owed today", amount: bill.owedToday }, 10.5, true);
  // The bills ahead under their own heading, so they never read as part of what is owed today.
  if (bill.firstBills.length || bill.later.length) {
    ensure(28);
    y += 4;
    write(BILLS_COMING_DUE, 10.5, { color: accent, bold: true, after: 1 });
  }
  for (const row of bill.firstBills) amountRow(row, 10);
  for (const row of bill.later) amountRow(row, 10);
  if (bill.toPayNow) {
    ensure(30);
    y += 2;
    rule(accent);
    amountRow({ text: "To pay now", amount: bill.toPayNow }, 12, true);
  }
  y += 3;
  for (const note of bill.notes) write(note, 8.5, { color: MUTED });
  for (const words of bill.duesWords) write(words, 8.5, { color: MUTED });
  y += 6;

  if (block) {
    ensure(LETTER_QR_PT + 4);
    y += drawPayBlock(pdf, block, MARGIN, y, LETTER_QR_PT) + 8;
  }

  ensure(60);
  write(block ? "Three ways to pay" : "How to pay", 10.5, { color: accent, bold: true, after: 2 });
  const ways = [
    ...(block ? [`Scan the code. You see your bill and ${ctx.feeWords}. No account needed.`, "Type the short link into any browser."] : []),
    ctx.checkWords,
  ];
  ways.forEach((way, i) => write(`${i + 1}. ${way}`, 9.5));
  y += 4;
  if (block) {
    write(`After the date by the code, go to ${ctx.paymentsUrl.replace(/^https?:\/\//, "")}, or mail a check.`, 8.5, { color: MUTED });
    write("Want autopay or receipts in one place? After you pay you can create an account. It's optional.", 8.5, { color: MUTED, after: 4 });
  }
  if (ctx.questions) write(`Questions: ${ctx.questions}`, 9.5, { after: 4 });
  ensure(14);
  write(ctx.signOff, 10, { bold: true });
}

export const letterDocs = (ctx: LetterContext, pages: LetterPage[]): DrawnPdfDoc[] => pages.map((page) => ({ draw: (pdf) => drawLetter(pdf, ctx, page) }));

export const renderLaunchLetters = (ctx: LetterContext, pages: LetterPage[]): Promise<Buffer> => renderMoneyPdf(letterDocs(ctx, pages));
