/**
 * The community's letterhead on every generated document
 * (docs/plan-branded-documents.md §2, §3.1). jsPDF draws the same in Node and
 * the browser, so the drawing lives here, with jsPDF types only: the logo (or
 * the icon), the community's name in its accent, the kind of document at the
 * top right, an accent rule; a running head for later pages and a footer with
 * the page count.
 *
 * The look is the meeting agenda's, unchanged: the papers draw through this.
 */
import type { jsPDF } from "jspdf";

export type Rgb = [number, number, number];

/** What a document needs of the community to carry its brand. */
export interface DocumentBrand {
  /** The community's name as it reads on its pages. */
  name: string;
  legalName: string | null;
  /** The postal address, one line per entry; shown when the document goes to a household. */
  addressLines: string[];
  /** The accent as a hex string; darkened here when it fails on white. */
  accent: string | null;
  /** PNG bytes of the logo. */
  logo: Uint8Array | null;
  /** PNG bytes of the square icon, drawn when there is no logo. */
  icon: Uint8Array | null;
  contactLine: string | null;
}

export const INK: Rgb = [17, 24, 39];
export const MUTED: Rgb = [90, 98, 112];

export const PAGE_W = 612;
export const PAGE_H = 792;
export const MARGIN = 54;
export const RIGHT = PAGE_W - MARGIN;
export const WIDTH = RIGHT - MARGIN;
/** Where content starts on a page under the running head. */
export const TOP_NEXT = 76;

const LOGO_MAX_H = 44;
const LOGO_MAX_W = 150;
const ICON = 32;
const NAME_LEAD = 19;
const ADDRESS_LEAD = 12;

// ── Text and images ─────────────────────────────────────────────────────────

/** The standard PDF fonts have no en or em dash and no U+2212 minus. */
export const pdfText = (s: string): string => s.replace(/[‒-―−]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

/** A PNG's own size, so the logo keeps its shape. */
export function pngSize(bytes: Uint8Array): { w: number; h: number } | null {
  if (bytes.length < 24 || bytes[1] !== 0x50 || bytes[2] !== 0x4e) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const w = view.getUint32(16);
  const h = view.getUint32(20);
  return w && h ? { w, h } : null;
}

// ── Colour ──────────────────────────────────────────────────────────────────

/** A hex colour as RGB; ink when it is not one. */
export function accentRgb(hex: string | null): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
  if (!m) return INK;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** WCAG contrast ratio of a colour on white. */
export const contrastOnWhite = (rgb: Rgb): number => 1.05 / (luminance(rgb) + 0.05);

/**
 * The accent, darkened until it reads on white (4.5:1, the text threshold).
 * It carries the rule, the callout headers (white text on it) and the section
 * titles, so one colour that passes on white passes everywhere.
 */
export function accentOnWhite(rgb: Rgb): Rgb {
  let out: Rgb = [...rgb];
  for (let i = 0; i < 40 && contrastOnWhite(out) < 4.5; i++) {
    out = [Math.round(out[0] * 0.92), Math.round(out[1] * 0.92), Math.round(out[2] * 0.92)];
  }
  return out;
}

/** The accent mixed toward white, for a callout's tinted box. */
export const tintOf = (rgb: Rgb, amount = 0.08): Rgb => rgb.map((c) => Math.round(255 - (255 - c) * amount)) as Rgb;

/** The brand's accent as every document prints it: readable on white. */
export const brandAccent = (brand: Pick<DocumentBrand, "accent">): Rgb => accentOnWhite(accentRgb(brand.accent));

/** The pale accent of rules under the running head and above the footer. */
const edgeOf = (brand: Pick<DocumentBrand, "accent">): Rgb => tintOf(brandAccent(brand), 0.35);

// ── Drawing ─────────────────────────────────────────────────────────────────

/**
 * The current page's width and height in points: the page the document is on,
 * portrait letter when jsPDF says none. Landscape pages (the register) draw
 * their rules and footer to their own edges.
 */
export function pageOf(pdf: jsPDF): { w: number; h: number } {
  const size = (pdf as { internal?: { pageSize?: { getWidth?: () => number; getHeight?: () => number } } }).internal?.pageSize;
  const w = size?.getWidth?.();
  const h = size?.getHeight?.();
  return { w: w && w > 0 ? w : PAGE_W, h: h && h > 0 ? h : PAGE_H };
}

export interface LetterheadOptions {
  /** Top right, in the accent: "AGENDA", "RECEIPT". None on a letter. */
  kind: string | null;
  /** The address under the name: for documents that go to a household. */
  showAddress: boolean;
  /** The top of the letterhead; the logo's top edge. */
  top: number;
  /** Measure only: nothing is drawn, the same bottom is returned. */
  dry?: boolean;
}

const font = (pdf: jsPDF, size: number, color: Rgb, bold = false) => {
  pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(color[0], color[1], color[2]);
};

/** The name at 16 pt in two lines at most; else smaller, down to 12, the last line cut short with an ellipsis. */
function fitName(pdf: jsPDF, name: string, width: number, accent: Rgb): { size: number; lines: string[]; cut?: true } {
  for (const size of [16, 15, 14, 13, 12]) {
    font(pdf, size, accent, true);
    const lines = pdf.splitTextToSize(name, width) as string[];
    if (lines.length <= 2 || size === 12) {
      if (lines.length <= 2) return { size, lines };
      let last = lines[1]!;
      while (last && pdf.getTextWidth(`${last}...`) > width) last = last.slice(0, -1);
      return { size, lines: [lines[0]!, `${last.trimEnd()}...`], cut: true };
    }
  }
  return { size: 16, lines: [name] };
}

/** Where the name starts: right of the logo (within 150 × 44) or the icon, else at the margin. */
function textLeft(brand: DocumentBrand): number {
  const logoSize = brand.logo ? pngSize(brand.logo) : null;
  if (logoSize) return MARGIN + logoSize.w * Math.min(LOGO_MAX_W / logoSize.w, LOGO_MAX_H / logoSize.h) + 12;
  if (brand.icon && pngSize(brand.icon)) return MARGIN + ICON + 12;
  return MARGIN;
}

/** The width the kind keeps at the right; the name and address take the rest. */
function kindRoomOf(pdf: jsPDF, kind: string | null, accent: Rgb): number {
  font(pdf, 12, accent, true);
  return Math.max(110, kind ? pdf.getTextWidth(kind) + 16 : 0);
}

/**
 * Whether `kind` can sit at the top right without cutting the community's
 * name short beside it (two lines, 12 pt at the least). A document whose kind
 * does not fit puts it under the rule instead.
 */
export function kindFits(pdf: jsPDF, brand: DocumentBrand, kind: string): boolean {
  const accent = brandAccent(brand);
  const cutWith = (room: number) => !!fitName(pdf, pdfText(brand.name), pageOf(pdf).w - MARGIN - room - textLeft(brand), accent).cut;
  // A name too long for any letterhead is cut anyway; only a cut the kind causes moves it.
  return !cutWith(kindRoomOf(pdf, pdfText(kind.toUpperCase()), accent)) || cutWith(110);
}

/**
 * Draw the letterhead and return where the document's own content starts:
 * 20 pt under the accent rule.
 */
export function drawLetterhead(pdf: jsPDF, brand: DocumentBrand, opts: LetterheadOptions): number {
  const { top, dry = false } = opts;
  const accent = brandAccent(brand);

  // The mark: the logo within 150 × 44, kept in shape; else the icon at 32 square; else nothing.
  const logoSize = brand.logo ? pngSize(brand.logo) : null;
  const iconSize = !logoSize && brand.icon ? pngSize(brand.icon) : null;
  let x = MARGIN;
  let markH = 0;
  if (brand.logo && logoSize) {
    const scale = Math.min(LOGO_MAX_W / logoSize.w, LOGO_MAX_H / logoSize.h);
    markH = logoSize.h * scale;
    if (!dry) pdf.addImage(brand.logo, "PNG", MARGIN, top, logoSize.w * scale, markH, "letterhead-logo", "FAST");
    x = MARGIN + logoSize.w * scale + 12;
  } else if (brand.icon && iconSize) {
    markH = ICON;
    if (!dry) pdf.addImage(brand.icon, "PNG", MARGIN, top, ICON, ICON, "letterhead-icon", "FAST");
    x = MARGIN + ICON + 12;
  }

  const right = pageOf(pdf).w - MARGIN;
  // The kind takes what it needs at the right, so a long one ("FINANCIAL REPORT") never runs into the name or address.
  const kind = opts.kind ? pdfText(opts.kind.toUpperCase()) : null;
  const textW = right - kindRoomOf(pdf, kind, accent) - x;
  // The name keeps to two lines: a long one steps down in size rather than losing its end.
  const { size: nameSize, lines: nameLines } = fitName(pdf, pdfText(brand.name), textW, accent);
  const nameLead = (nameSize * NAME_LEAD) / 16;
  const nameBlock = nameLines.length * nameLead;
  let addressLines: string[] = [];
  if (opts.showAddress && brand.addressLines.length) {
    font(pdf, 9, MUTED);
    addressLines = brand.addressLines.flatMap((l) => pdf.splitTextToSize(pdfText(l), textW) as string[]).slice(0, 3);
  }
  const block = nameBlock + (addressLines.length ? 3 + addressLines.length * ADDRESS_LEAD : 0);
  // Without an address the band is the agenda's: the mark's height, at least 26.
  const bandH = Math.max(markH, 26, addressLines.length ? block : 0);
  const start = top + (bandH - block) / 2;

  if (!dry) {
    nameLines.forEach((l, i) => {
      font(pdf, nameSize, accent, true);
      pdf.text(l, x, start + (nameSize * 14) / 16 + i * nameLead);
    });
    addressLines.forEach((l, i) => {
      font(pdf, 9, MUTED);
      pdf.text(l, x, start + nameBlock + 12 + i * ADDRESS_LEAD);
    });
    if (kind) {
      font(pdf, 12, accent, true);
      pdf.text(kind, right, top + bandH / 2 + 4, { align: "right" });
    }
  }

  const rule = top + bandH + 9;
  if (!dry) pdf.setDrawColor(accent[0], accent[1], accent[2]).setLineWidth(1.75).line(MARGIN, rule, right, rule);
  return rule + 20;
}

/**
 * The head of every page after the first: one muted line and a pale accent
 * rule. `text` defaults to "Name · Kind". Returns where content starts.
 */
export function drawRunningHead(pdf: jsPDF, brand: DocumentBrand, kind: string | null, opts: { text?: string } = {}): number {
  const edge = edgeOf(brand);
  font(pdf, 8.5, MUTED);
  pdf.text(pdfText(opts.text ?? [brand.name, kind].filter(Boolean).join(" · ")), MARGIN, 42);
  pdf.setDrawColor(edge[0], edge[1], edge[2]).setLineWidth(0.5).line(MARGIN, 50, pageOf(pdf).w - MARGIN, 50);
  return TOP_NEXT;
}

/**
 * The foot of the current page: a pale accent rule, "Name · Kind" (or `text`)
 * on the left, cut to one line, and "Page n of m" on the right. `platformLine`
 * adds "Made with HOA Connect" under it, on the last page only.
 */
export function drawFooter(pdf: jsPDF, brand: DocumentBrand, kind: string | null, page: number, pages: number, opts: { text?: string; platformLine?: boolean } = {}): void {
  const edge = edgeOf(brand);
  const { w, h } = pageOf(pdf);
  const right = w - MARGIN;
  pdf.setDrawColor(edge[0], edge[1], edge[2]).setLineWidth(0.5).line(MARGIN, h - 44, right, h - 44);
  font(pdf, 8.5, MUTED);
  const left = (pdf.splitTextToSize(pdfText(opts.text ?? [brand.name, kind].filter(Boolean).join(" · ")), right - MARGIN - 90) as string[])[0] ?? "";
  pdf.text(left, MARGIN, h - 30);
  pdf.text(`Page ${page} of ${pages}`, right, h - 30, { align: "right" });
  if (opts.platformLine && page === pages) {
    font(pdf, 7.5, MUTED);
    pdf.text("Made with HOA Connect", MARGIN, h - 18);
  }
}
