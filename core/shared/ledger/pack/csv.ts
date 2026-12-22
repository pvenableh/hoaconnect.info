/** A CSV a spreadsheet opens: UTF-8 with a byte-order mark, CRLF rows, quotes where needed, no formula injection. Pure. */
const needsQuote = /[",\r\n]/;
/** A cell that starts with = + - @ is read as a formula by a spreadsheet; a leading apostrophe stops that (text cells only; a plain number such as -12.50 is left alone). */
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;
const safe = (s: string) => (/^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s);

export type Cell = string | number | null | undefined;

export function csvCell(v: Cell, opts: { text?: boolean } = {}): string {
  if (v == null) return "";
  const raw = typeof v === "number" ? String(v) : opts.text === false ? v : safe(v);
  return needsQuote.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

/** Rows to one CSV string. Numbers are never quoted or altered; strings are made safe. */
export function toCsv(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  const lines = [header.map((h) => csvCell(h)).join(","), ...rows.map((r) => r.map((c) => csvCell(c)).join(","))];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Cents as plain dollars, "1234.50" (no thousands separator, no symbol), so a spreadsheet reads a number. */
export const dollars = (cents: number): string => `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;
