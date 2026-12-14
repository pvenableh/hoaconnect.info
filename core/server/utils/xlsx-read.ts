/**
 * The first sheet of an .xlsx file as rows of text (D-150,
 * docs/spec-payments-onboarding.md §2.2). No dependency: the file is a zip,
 * read by its central directory and inflated with node:zlib, and the sheet's
 * XML is read with a few patterns. Enough for a filled-in template; anything
 * it cannot read throws `XlsxError`, and the person is asked to save as CSV.
 *
 * Shared strings, inline strings, formula results, numbers and booleans are
 * read. A number in a date-formatted cell becomes "YYYY-MM-DD" (the 1900 or
 * 1904 system). Empty cells are "".
 */
import { inflateRawSync } from "node:zlib";

export class XlsxError extends Error {}

/** No single part of the workbook may unpack past this (a zip bomb stops here). */
const MAX_PART_BYTES = 30 * 1024 * 1024;
const MAX_ROWS = 10_000;
const MAX_COLUMNS = 200;

interface Entry {
  method: number;
  size: number;
  offset: number;
}

function directory(buf: Buffer): Map<string, Entry> {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new XlsxError("not a zip");
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = new Map<string, Entry>();
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw new XlsxError("bad directory");
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const comment = buf.readUInt16LE(at + 32);
    const offset = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLength);
    out.set(name, { method, size, offset });
    at += 46 + nameLength + extra + comment;
  }
  return out;
}

function part(buf: Buffer, entries: Map<string, Entry>, name: string): string | null {
  const e = entries.get(name);
  if (!e) return null;
  if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) throw new XlsxError("bad entry");
  // The local header's own name and extra lengths: they may differ from the directory's.
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  const data = buf.subarray(start, start + e.size);
  if (e.method === 0) return data.toString("utf8");
  if (e.method !== 8) throw new XlsxError("unknown compression");
  return inflateRawSync(data, { maxOutputLength: MAX_PART_BYTES }).toString("utf8");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()]!,
    )
    // Excel's own escape for a control character, e.g. _x000D_ for a line break.
    .replace(/_x([0-9A-F]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return m ? decode(m[1]!) : null;
};

/** `<x>…</x>` and `<x/>` elements: [attributes, inner]. A tag name may carry a prefix. */
function elements(xml: string, name: string): Array<[string, string]> {
  const re = new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, "g");
  return [...xml.matchAll(re)].map((m) => [m[1] ?? "", m[2] ?? ""]);
}

/** The text of a string item: its runs joined, phonetic hints left out. */
const textOf = (inner: string) =>
  elements(inner.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, ""), "t")
    .map(([, t]) => decode(t))
    .join("");

/** Built-in number formats that are dates (ECMA-376 §18.8.30). */
const BUILTIN_DATES = new Set([14, 15, 16, 17, 22, 27, 30, 36, 50, 57]);

/** Which cell styles (by index) show a date. */
function dateStyles(styles: string | null): Set<number> {
  const out = new Set<number>();
  if (!styles) return out;
  const custom = new Map<number, string>();
  for (const [a] of elements(styles, "numFmt")) custom.set(Number(attr(a, "numFmtId")), attr(a, "formatCode") ?? "");
  const xfs = elements(styles, "cellXfs")[0]?.[1] ?? "";
  elements(xfs, "xf").forEach(([a], i) => {
    const id = Number(attr(a, "numFmtId"));
    // Quoted text and [colour] blocks may hold any letter.
    const code = (custom.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    if (BUILTIN_DATES.has(id) || /[yd]/i.test(code)) out.add(i);
  });
  return out;
}

/** An Excel day number as "YYYY-MM-DD". Day 60 of the 1900 system never existed. */
export function serialDay(serial: number, date1904 = false): string {
  const days = Math.floor(serial);
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30);
  return new Date(epoch + days * 86_400_000).toISOString().slice(0, 10);
}

/** "3.5714000000000001" as the sheet shows it; a whole number without a point. */
const numberText = (raw: string) => {
  const n = Number(raw);
  return Number.isFinite(n) ? String(Number(n.toPrecision(15))) : raw;
};

/** "BC" → 54 (zero-based). */
const columnOf = (ref: string) => {
  let n = 0;
  for (const ch of /^[A-Z]*/.exec(ref)![0]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** The first sheet's rows, every row as long as its last filled cell; a skipped row is []. */
export function readXlsx(buf: Buffer): string[][] {
  try {
    const entries = directory(buf);
    const workbook = part(buf, entries, "xl/workbook.xml");
    if (!workbook) throw new XlsxError("no workbook");
    const date1904 = /date1904="(1|true)"/.test(workbook);

    // The first sheet in the workbook's order, by its relation.
    const rid = attr(elements(workbook, "sheet")[0]?.[0] ?? "", "r:id");
    const rels = part(buf, entries, "xl/_rels/workbook.xml.rels") ?? "";
    const target = elements(rels, "Relationship").find(([a]) => attr(a, "Id") === rid)?.[0];
    const path = target ? attr(target, "Target")! : "worksheets/sheet1.xml";
    const sheet = part(buf, entries, path.startsWith("/") ? path.slice(1) : `xl/${path}`);
    if (sheet == null) throw new XlsxError("no sheet");

    const strings = elements(part(buf, entries, "xl/sharedStrings.xml") ?? "", "si").map(([, inner]) => textOf(inner));
    const dates = dateStyles(part(buf, entries, "xl/styles.xml"));

    const rows: string[][] = [];
    for (const [rowAttrs, rowXml] of elements(sheet, "row")) {
      const at = Number(attr(rowAttrs, "r") ?? rows.length + 1) - 1;
      if (at >= MAX_ROWS) break;
      const row: string[] = [];
      let next = 0;
      for (const [a, inner] of elements(rowXml, "c")) {
        const ref = attr(a, "r");
        const col = ref ? columnOf(ref) : next;
        next = col + 1;
        if (col >= MAX_COLUMNS) continue;
        const type = attr(a, "t");
        const v = elements(inner, "v")[0]?.[1];
        let value = "";
        if (type === "inlineStr") value = textOf(elements(inner, "is")[0]?.[1] ?? "");
        else if (v === undefined) value = "";
        else if (type === "s") value = strings[Number(v)] ?? "";
        else if (type === "str" || type === "d") value = decode(v).slice(0, type === "d" ? 10 : undefined);
        else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
        else if (type === "e") value = "";
        else value = dates.has(Number(attr(a, "s") ?? 0)) && Number(v) > 0 ? serialDay(Number(v), date1904) : numberText(v);
        if (!value) continue;
        while (row.length < col) row.push("");
        row[col] = value;
      }
      while (rows.length < at) rows.push([]);
      rows[at] = row;
    }
    return rows;
  } catch (e) {
    if (e instanceof XlsxError) throw e;
    throw new XlsxError(e instanceof Error ? e.message : "unreadable");
  }
}
