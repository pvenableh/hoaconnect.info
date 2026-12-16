/**
 * Draw a meeting paper (agenda or minutes) as a PDF (docs/plan-meeting-papers.md
 * §6). jsPDF on the server, Helvetica, letter portrait, vector text, imported
 * lazily like every other PDF here. `meetingPaperLayout` (core/shared/meetings/
 * paper/layout.ts) decides what is drawn; this file is geometry.
 *
 * Pages: the community's logo and name with the kind of paper at the top right,
 * an accent rule, the meeting's title, when and where; a running head on later
 * pages; a footer with the page count on every page. A group that fits on one
 * page is never split (an item with its children, a callout); a group longer
 * than a page flows and a table repeats its header on the next page.
 *
 * Every drawing call goes through a pen that can run "dry": the same code
 * measures a group before it is drawn, so measuring and drawing cannot disagree.
 */
import type { jsPDF } from "jspdf";
import { accentOnWhite, tintOf, type PaperLayout, type PdfGroup, type PdfRow, type Rgb } from "#core/shared/meetings/paper/layout";
import { accentRgb, pdfText, pngSize } from "./launch-letter";

export interface PaperPdfContext {
  /** PNG bytes of the community's logo, when it has one. */
  logo: Uint8Array | null;
  /** The community's accent as a hex string; darkened here when it fails on white. */
  accent: string | null;
}

const INK: Rgb = [17, 24, 39];
const MUTED: Rgb = [90, 98, 112];
const WHITE: Rgb = [255, 255, 255];

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 54;
const RIGHT = PAGE_W - MARGIN;
const WIDTH = RIGHT - MARGIN;
const TOP_NEXT = 76;
const BOTTOM = PAGE_H - 62;
const LOGO_MAX_H = 44;
const LOGO_MAX_W = 150;
const CELL_X = 6;
const CELL_Y = 5;

export function drawMeetingPaper(pdf: jsPDF, ctx: PaperPdfContext, layout: PaperLayout): void {
  const accent = accentOnWhite(accentRgb(ctx.accent));
  const tint = tintOf(accent, 0.07);
  const edge = tintOf(accent, 0.35);

  let y = MARGIN;
  let dry = false;
  /** Rows may start a new page where they stand (a group too long for one page). */
  let flow = false;

  const font = (size: number, color: Rgb = INK, bold = false) => {
    pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(color[0], color[1], color[2]);
  };
  const wrap = (value: string, size: number, maxW: number, bold = false): string[] => {
    font(size, INK, bold);
    return pdf.splitTextToSize(pdfText(value), maxW) as string[];
  };
  const text = (value: string, x: number, baseline: number, size: number, color: Rgb, opts: { bold?: boolean; align?: "left" | "right" | "center" } = {}) => {
    if (dry) return;
    font(size, color, opts.bold);
    pdf.text(pdfText(value), x, baseline, opts.align ? { align: opts.align } : undefined);
  };
  const fill = (x: number, top: number, w: number, h: number, color: Rgb) => {
    if (dry) return;
    pdf.setFillColor(color[0], color[1], color[2]).rect(x, top, w, h, "F");
  };
  const stroke = (x1: number, y1: number, x2: number, y2: number, color: Rgb, width = 0.5) => {
    if (dry) return;
    pdf.setDrawColor(color[0], color[1], color[2]).setLineWidth(width).line(x1, y1, x2, y2);
  };

  const pageNo = { n: 1 };
  const newPage = () => {
    if (dry) return;
    pdf.addPage();
    pageNo.n += 1;
    text(layout.running, MARGIN, 42, 8.5, MUTED);
    stroke(MARGIN, 50, RIGHT, 50, edge, 0.5);
    y = TOP_NEXT;
  };
  /** Start a new page when `h` does not fit, but only where rows may flow. */
  const ensure = (h: number) => {
    if (!dry && flow && y + h > BOTTOM) newPage();
  };

  // ── Header ────────────────────────────────────────────────────────────────

  const drawHeader = () => {
    const size = ctx.logo ? pngSize(ctx.logo) : null;
    let x = MARGIN;
    let logoH = 0;
    if (ctx.logo && size) {
      const scale = Math.min(LOGO_MAX_W / size.w, LOGO_MAX_H / size.h);
      logoH = size.h * scale;
      if (!dry) pdf.addImage(ctx.logo, "PNG", MARGIN, y, size.w * scale, logoH, "paper-logo", "FAST");
      x = MARGIN + size.w * scale + 12;
    }
    const bandH = Math.max(logoH, 26);
    font(16, accent, true);
    const nameLines = wrap(layout.community, 16, RIGHT - 110 - x, true).slice(0, 2);
    const nameBlock = nameLines.length * 19;
    nameLines.forEach((l, i) => text(l, x, y + (bandH - nameBlock) / 2 + 14 + i * 19, 16, accent, { bold: true }));
    text(layout.kindLabel, RIGHT, y + bandH / 2 + 4, 12, accent, { bold: true, align: "right" });
    y += bandH + 9;
    stroke(MARGIN, y, RIGHT, y, accent, 1.75);
    y += 20;

    for (const line of wrap(layout.title, 20, WIDTH, true)) {
      text(line, MARGIN, y + 16, 20, INK, { bold: true });
      y += 25;
    }
    y += 2;
    const fact = (value: string | null, size = 11, color: Rgb = INK) => {
      if (!value) return;
      for (const line of wrap(value, size, WIDTH)) {
        text(line, MARGIN, y + size, size, color);
        y += size + 4;
      }
    };
    fact(layout.when);
    fact(layout.where);
    if (layout.join) {
      const top = y;
      fact(layout.join, 10, MUTED);
      if (layout.joinUrl && !dry) pdf.link(MARGIN, top, WIDTH, y - top, { url: layout.joinUrl });
    }
    y += 10;
    if (layout.draftLine) {
      const h = 24;
      if (!dry) {
        pdf.setFillColor(243, 244, 246).setDrawColor(INK[0], INK[1], INK[2]).setLineWidth(1).rect(MARGIN, y, WIDTH, h, "FD");
      }
      text(layout.draftLine, MARGIN + WIDTH / 2, y + 16, 10.5, INK, { bold: true, align: "center" });
      y += h + 12;
    }
  };

  // ── Rows ──────────────────────────────────────────────────────────────────

  const section = (row: Extract<PdfRow, { kind: "section" }>, atTop: boolean) => {
    const lines = wrap(row.title, 12.5, WIDTH, true);
    const h = (atTop ? 0 : 10) + lines.length * 16 + 12;
    ensure(h + 44);
    if (!atTop) y += 10;
    for (const l of lines) {
      text(l, MARGIN, y + 12, 12.5, INK, { bold: true });
      y += 16;
    }
    stroke(MARGIN, y + 1, RIGHT, y + 1, edge, 0.75);
    y += 11;
  };

  const item = (row: Extract<PdfRow, { kind: "item" }>) => {
    const depth = Math.min(row.depth, 2);
    const indent = MARGIN + depth * 24;
    const labelW = depth === 2 ? 14 : 22;
    const x = indent + labelW;
    const size = depth === 0 ? 11.5 : 10.5;
    const lead = size * 1.32;
    font(9.5);
    const detailW = row.detail ? pdf.getTextWidth(pdfText(row.detail)) : 0;
    const maxW = RIGHT - x - (detailW ? detailW + 16 : 0);
    const lines = wrap(row.text, size, maxW);
    const noteLines = row.note ? wrap(row.note, 9.5, RIGHT - x) : [];
    const h = lines.length * lead + (noteLines.length ? noteLines.length * 12.5 + 2 : 0) + (depth === 0 ? 7 : 4);
    ensure(h);
    if (depth === 2) {
      if (!dry) pdf.setFillColor(MUTED[0], MUTED[1], MUTED[2]).circle(indent + 4, y + size * 0.62, 1.6, "F");
    } else {
      text(row.label, indent, y + size, size, depth === 0 ? accent : MUTED, { bold: true });
    }
    lines.forEach((l, i) => text(l, x, y + size + i * lead, size, INK));
    if (row.detail) text(row.detail, RIGHT, y + size, 9.5, MUTED, { align: "right" });
    y += lines.length * lead;
    if (noteLines.length) {
      y += 2;
      noteLines.forEach((l, i) => text(l, x, y + 9.5 + i * 12.5, 9.5, MUTED));
      y += noteLines.length * 12.5;
    }
    y += depth === 0 ? 7 : 4;
  };

  const paragraph = (row: Extract<PdfRow, { kind: "paragraph" }>) => {
    const lead = 14.5;
    const lines = row.text.split("\n").flatMap((l) => (l.trim() === "" ? [""] : wrap(l, 10.5, WIDTH)));
    for (const [i, l] of lines.entries()) {
      // No stray line: a paragraph's first or last line does not sit alone on a page.
      const pair = lines.length > 2 && (i === 0 || i === lines.length - 2);
      ensure(pair ? lead * 2 : lead);
      if (l) text(l, MARGIN, y + 10.5, 10.5, INK);
      y += l ? lead : lead * 0.6;
    }
    y += 4;
  };

  const caption = (title: string) => {
    for (const l of wrap(title, 9.5, WIDTH, true)) {
      text(l.toUpperCase(), MARGIN, y + 9, 9, accent, { bold: true });
      y += 14;
    }
    y += 1;
  };

  const box = (row: Extract<PdfRow, { kind: "box" }>) => {
    const pad = 9;
    const lines = row.text.split("\n").flatMap((l) => (l.trim() === "" ? [""] : wrap(l, 10, WIDTH - pad * 2 - 4)));
    if (row.title) {
      ensure(40);
      caption(row.title);
    }
    const lead = 13.5;
    const band = (h: number) => {
      fill(MARGIN, y, WIDTH, h, tint);
      fill(MARGIN, y, 3.5, h, accent);
    };
    if (!flow || dry) {
      // One piece: a single fill, no seams between lines.
      const h = lines.length * lead + pad * 2;
      band(h);
      lines.forEach((l, i) => l && text(l, MARGIN + pad + 4, y + pad + 10 + i * lead, 10, INK));
      y += h + 2;
      return;
    }
    ensure(lead + pad * 2);
    band(pad);
    y += pad;
    for (const l of lines) {
      if (y + lead > BOTTOM) newPage();
      band(lead + 0.5);
      if (l) text(l, MARGIN + pad + 4, y + 10, 10, INK);
      y += lead;
    }
    band(pad);
    y += pad + 2;
  };

  const table = (row: Extract<PdfRow, { kind: "table" }>) => {
    const total = row.columns.reduce((n, c) => n + c.weight, 0);
    const widths = row.columns.map((c) => (c.weight / total) * WIDTH);
    const xs = widths.map((_, i) => MARGIN + widths.slice(0, i).reduce((n, w) => n + w, 0));
    const headH = 20;

    const header = () => {
      fill(MARGIN, y, WIDTH, headH, accent);
      row.columns.forEach((c, i) => text(c.label.toUpperCase(), xs[i]! + CELL_X, y + 13.5, 8, WHITE, { bold: true }));
      y += headH;
    };
    const rowHeight = (cells: string[]) => {
      let lines = 1;
      cells.forEach((c, i) => {
        lines = Math.max(lines, wrap(c || " ", 9.5, widths[i]! - CELL_X * 2, !!row.columns[i]!.bold).length);
      });
      return lines * 12.5 + CELL_Y * 2;
    };

    if (row.title) {
      ensure(14 + headH + rowHeight(row.rows[0] ?? []) + 4);
      caption(row.title);
    }
    ensure(headH + rowHeight(row.rows[0] ?? []));
    header();
    row.rows.forEach((cells, r) => {
      const h = rowHeight(cells);
      if (flow && !dry && y + h > BOTTOM) {
        newPage();
        header();
      }
      fill(MARGIN, y, WIDTH, h, tint);
      cells.forEach((c, i) => {
        wrap(c, 9.5, widths[i]! - CELL_X * 2, !!row.columns[i]!.bold).forEach((l, k) => {
          text(l, xs[i]! + CELL_X, y + CELL_Y + 9.5 + k * 12.5, 9.5, INK, { bold: !!row.columns[i]!.bold });
        });
      });
      stroke(MARGIN, y, MARGIN, y + h, edge);
      stroke(RIGHT, y, RIGHT, y + h, edge);
      // A divider is drawn at the TOP of the row that follows it, after that row's tint, never at the foot
      // of the row above: the next row's fill would paint over half of it and a viewer can lose the line.
      if (r > 0) stroke(MARGIN, y, RIGHT, y, edge, 0.5);
      if (r === row.rows.length - 1) stroke(MARGIN, y + h, RIGHT, y + h, edge, 0.75);
      y += h;
    });
    y += 6;
  };

  const attendance = (row: Extract<PdfRow, { kind: "attendance" }>) => {
    const labelW = 52;
    const lists: Array<[string, string[]]> = [];
    if (row.present.length) lists.push(["Present", row.present]);
    if (row.absent.length) lists.push(["Absent", row.absent]);
    const rowsOf = lists.map(([label, names]) => ({ label, lines: wrap(names.join("; "), 10, WIDTH - labelW - CELL_X * 2) }));
    // The quorum is one bold line, in the same words as the page and the email.
    const quorumH = row.quorum ? 19 : 0;
    const h = rowsOf.reduce((n, r) => n + r.lines.length * 13.5 + 6, 0) + quorumH + 8;
    ensure(h + 20);
    caption("Attendance");
    fill(MARGIN, y, WIDTH, h, tint);
    fill(MARGIN, y, 3.5, h, accent);
    y += 8;
    if (row.quorum) {
      text(row.quorum, MARGIN + 12, y + 10, 10, INK, { bold: true });
      y += quorumH;
    }
    for (const r of rowsOf) {
      text(r.label, MARGIN + 12, y + 10, 9.5, accent, { bold: true });
      r.lines.forEach((l, i) => text(l, MARGIN + 12 + labelW, y + 10 + i * 13.5, 10, INK));
      y += r.lines.length * 13.5 + 6;
    }
    y += 6;
  };

  const drawRow = (r: PdfRow, first: boolean) => {
    if (r.kind === "section") section(r, first);
    else if (r.kind === "item") item(r);
    else if (r.kind === "paragraph") paragraph(r);
    else if (r.kind === "box") box(r);
    else if (r.kind === "table") table(r);
    else attendance(r);
  };

  const drawGroup = (g: PdfGroup) => {
    g.rows.forEach((r, i) => drawRow(r, i === 0 && y <= TOP_NEXT + 1));
    y += 8;
  };

  /** The height a group takes, measured with nothing drawn. */
  const measure = (g: PdfGroup): number => {
    const keepY = y;
    dry = true;
    flow = false;
    y = 0;
    g.rows.forEach((r, i) => drawRow(r, i === 0));
    y += 8;
    const h = y;
    dry = false;
    y = keepY;
    return h;
  };

  // ── Page ──────────────────────────────────────────────────────────────────

  drawHeader();
  for (const g of layout.groups) {
    const h = measure(g);
    if (g.keep && h <= BOTTOM - TOP_NEXT) {
      if (y + h > BOTTOM) newPage();
      flow = false;
    } else {
      flow = true;
    }
    drawGroup(g);
    flow = false;
  }

  if (layout.signedLine) {
    // Signed minutes: the typed signature takes the place of the blank Secretary and Date lines.
    const lines = pdf.splitTextToSize(pdfText(layout.signedLine), WIDTH) as string[];
    const h = 20 + lines.length * 14;
    if (y + 24 + h > BOTTOM) newPage();
    y += 30;
    stroke(MARGIN, y, RIGHT, y, INK, 0.75);
    lines.forEach((l, i) => text(l, MARGIN, y + 16 + i * 14, 11, INK, { bold: true }));
    y += h;
  } else if (layout.signatures.length) {
    const h = 64;
    if (y + 24 + h > BOTTOM) newPage();
    y += 30;
    const widths = [WIDTH * 0.62, WIDTH * 0.3];
    let x = MARGIN;
    layout.signatures.forEach((label, i) => {
      const w = widths[i] ?? WIDTH * 0.3;
      stroke(x, y + 24, x + w, y + 24, INK, 0.75);
      text(label, x, y + 37, 9, MUTED);
      x += w + WIDTH * 0.08;
    });
    y += h;
  }

  // Footer on every page, once the page count is known.
  const pages = pdf.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    pdf.setPage(p);
    stroke(MARGIN, PAGE_H - 44, RIGHT, PAGE_H - 44, edge, 0.5);
    font(8.5, MUTED);
    const left = (pdf.splitTextToSize(pdfText(layout.footer), WIDTH - 90) as string[])[0] ?? "";
    pdf.text(left, MARGIN, PAGE_H - 30);
    pdf.text(`Page ${p} of ${pages}`, RIGHT, PAGE_H - 30, { align: "right" });
  }
}

/** The paper as PDF bytes. jsPDF is imported here, so only the routes that draw pay for it. */
export async function renderMeetingPaperPdf(ctx: PaperPdfContext, layout: PaperLayout): Promise<Buffer> {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true });
  pdf.setProperties({ title: pdfText(`${layout.title} - ${layout.kindLabel === "AGENDA" ? "Agenda" : "Minutes"}`), creator: layout.community });
  drawMeetingPaper(pdf, ctx, layout);
  return Buffer.from(pdf.output("arraybuffer"));
}
