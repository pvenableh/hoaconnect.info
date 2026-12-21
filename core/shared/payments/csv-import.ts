/**
 * CSV in (docs/spec-payment-options.md §6.6): balances and payments from
 * another system's file. A row that cannot be read is listed with its line
 * number and blocks only itself. Pure.
 */
import { isCalendarDay } from "../receivables/record";

export const IMPORT_MAX_ROWS = 1000;
export const IMPORT_MAX_BYTES = 1024 * 1024;
export type LedgerKind = "balance" | "payment";

export interface LedgerUnit {
  id: string;
  number: string;
}

export interface LedgerRow {
  line: number;
  unitId: string;
  unitNumber: string;
  day: string;
  cents: number;
  method: string | null;
  reference: string | null;
  /** Counts identical payment rows within the file. */
  n: number;
}

export type LedgerParse =
  | { ok: true; rows: LedgerRow[]; problems: Array<{ line: number; message: string }> }
  | { ok: false; error: string };

/** RFC 4180, with quoted fields that hold commas and newlines. */
function split(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") endCell();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else cell += ch;
  }
  if (cell || row.length) endRow();
  return rows;
}

const HEADERS = {
  unit: ["unit", "unit number", "unit #", "apt", "apartment"],
  amount: ["balance", "amount", "amount due", "balance due"],
  day: ["date", "as of", "as of date", "payment date", "received"],
  method: ["method", "type", "payment method"],
  reference: ["reference", "ref", "check number", "check #", "confirmation"],
};

/** "$1,234.50", "(50.00)" and "-50.00", in cents; null when unreadable. */
export function readAmount(raw: string): number | null {
  let s = raw.trim().replace(/[$,\s]/g, "");
  const paren = /^\(.*\)$/.test(s);
  if (paren) s = s.slice(1, -1);
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return paren ? -Math.abs(cents) : cents;
}

/** "2026-12-01" or "12/1/2026". */
export function readDay(raw: string): string | null {
  const s = raw.trim();
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const day = us ? `${us[3]}-${us[1]!.padStart(2, "0")}-${us[2]!.padStart(2, "0")}` : s;
  return isCalendarDay(day) ? day : null;
}

const unitKey = (s: string) => s.trim().replace(/^(unit|apt\.?|#)\s*/i, "").toLowerCase();

export function parseLedgerCsv(text: string, ctx: { kind: LedgerKind; units: readonly LedgerUnit[]; today: string }): LedgerParse {
  if (new TextEncoder().encode(text).length > IMPORT_MAX_BYTES) return { ok: false, error: "The file is over 1 MB." };
  const table = split(text.replace(/^\uFEFF/, "")).filter((r) => r.some((c) => c.trim()));
  if (table.length < 2) return { ok: false, error: "The file has no rows." };
  if (table.length - 1 > IMPORT_MAX_ROWS) return { ok: false, error: `The file has more than ${IMPORT_MAX_ROWS} rows. Split it.` };
  const head = table[0]!.map((h) => h.trim().toLowerCase());
  const at = (names: string[]) => head.findIndex((h) => names.includes(h));
  const col = { unit: at(HEADERS.unit), amount: at(HEADERS.amount), day: at(HEADERS.day), method: at(HEADERS.method), reference: at(HEADERS.reference) };
  if (col.unit < 0 || col.amount < 0 || col.day < 0) return { ok: false, error: "The file needs columns for unit, amount and date." };

  const units = new Map(ctx.units.map((u) => [unitKey(u.number), u]));
  const rows: LedgerRow[] = [];
  const problems: Array<{ line: number; message: string }> = [];
  const seen = new Map<string, number>();
  const balanceUnits = new Map<string, number[]>();
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const bad = (message: string) => void problems.push({ line, message });
    const unit = units.get(unitKey(cells[col.unit] ?? ""));
    if (!unit) return bad(`No unit “${(cells[col.unit] ?? "").trim()}” here.`);
    const cents = readAmount(cells[col.amount] ?? "");
    if (cents == null || (ctx.kind === "payment" && cents <= 0)) return bad("The amount can't be read.");
    const day = readDay(cells[col.day] ?? "");
    if (!day) return bad("The date can't be read.");
    if (day > ctx.today) return bad("The date is in the future.");
    const method = (col.method >= 0 ? cells[col.method]?.trim().slice(0, 40) : "") || null;
    const reference = (col.reference >= 0 ? cells[col.reference]?.trim().slice(0, 80) : "") || null;
    const same = `${unit.id}:${day}:${cents}:${reference ?? ""}`;
    const n = (seen.get(same) ?? 0) + 1;
    seen.set(same, n);
    if (ctx.kind === "balance") balanceUnits.set(unit.id, [...(balanceUnits.get(unit.id) ?? []), line]);
    rows.push({ line, unitId: unit.id, unitNumber: unit.number, day, cents, method, reference, n });
  });
  // Two balances for one unit: neither is guessed.
  const doubled = new Set([...balanceUnits].filter(([, l]) => l.length > 1).map(([id]) => id));
  for (const id of doubled) for (const l of balanceUnits.get(id)!) problems.push({ line: l, message: "This unit has two balance rows." });
  return { ok: true, rows: rows.filter((r) => !doubled.has(r.unitId)), problems: problems.sort((a, b) => a.line - b.line) };
}

export const dedupeKeyFor = (orgId: string, kind: "ext" | "import", ledger: LedgerKind, r: LedgerRow): string =>
  kind === "ext" && ledger === "balance"
    ? `ext:${orgId}:balance:${r.unitId}:${r.day}`
    : `${kind === "ext" ? `ext:${orgId}:payment` : `import:${orgId}`}:${r.unitId}:${r.day}:${r.cents}:${r.reference ?? ""}:${r.n}`;
