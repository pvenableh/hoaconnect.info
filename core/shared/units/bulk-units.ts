/**
 * Many units at once (docs/plan-operate-first-ux.md §2 S4, Session 4).
 *
 * Two inputs, one output. A pattern ("floors 1–10, units 01–04" → 101…1004,
 * with an optional prefix) or pasted rows (one unit per line, an optional
 * second column for status, split on a tab or a comma). Each row comes back
 * with a plain-words error or none. Duplicates are flagged twice over: within
 * the input, and against the units the community already has.
 *
 * The same function runs in the sheet (the preview) and on the server (the
 * write), so what the admin saw is what gets created.
 */

export type BulkUnitStatus = "active" | "inactive";

export interface BulkUnitRow {
  /** 1-based position in the input: the line pasted, or the nth generated unit. */
  line: number;
  unit_number: string;
  status: BulkUnitStatus;
  /** Null when the row can be created. */
  error: string | null;
}

export interface UnitPattern {
  floorFrom: number;
  floorTo: number;
  unitFrom: number;
  unitTo: number;
  /** Width of the per-floor number: 2 makes 1 → "01". Default 2. */
  digits?: number;
  prefix?: string;
  status?: BulkUnitStatus;
}

/** One request never creates more than this. */
export const MAX_BULK_UNITS = 500;
export const MAX_UNIT_NUMBER_LENGTH = 40;

const HEADER_WORDS = new Set(["unit", "unit number", "unit_number", "unit #", "number", "#"]);

/** How unit numbers are compared: trimmed, case-insensitive. "Ph1" and "PH1" are one unit. */
export const unitKey = (n: string) => String(n ?? "").trim().toLowerCase();

export function parseUnitStatus(raw: unknown): BulkUnitStatus | null {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "" || s === "active") return "active";
  if (s === "inactive") return "inactive";
  return null;
}

/** The units a pattern makes, or why it cannot make them. */
export function unitNumbersFromPattern(p: UnitPattern): { numbers: string[]; error: string | null } {
  const ints = [p.floorFrom, p.floorTo, p.unitFrom, p.unitTo];
  if (ints.some((n) => !Number.isInteger(n) || n < 0)) {
    return { numbers: [], error: "Floors and unit numbers must be whole numbers, 0 or more." };
  }
  if (p.floorFrom > p.floorTo) return { numbers: [], error: "The first floor is after the last floor." };
  if (p.unitFrom > p.unitTo) return { numbers: [], error: "The first unit is after the last unit." };
  const count = (p.floorTo - p.floorFrom + 1) * (p.unitTo - p.unitFrom + 1);
  if (count > MAX_BULK_UNITS) {
    return { numbers: [], error: `That makes ${count} units; add at most ${MAX_BULK_UNITS} at a time.` };
  }
  const digits = Number.isInteger(p.digits) && p.digits! > 0 ? p.digits! : 2;
  const prefix = String(p.prefix ?? "").trim();
  const numbers: string[] = [];
  for (let f = p.floorFrom; f <= p.floorTo; f++) {
    for (let u = p.unitFrom; u <= p.unitTo; u++) {
      numbers.push(`${prefix}${f}${String(u).padStart(digits, "0")}`);
    }
  }
  return { numbers, error: null };
}

/**
 * Mark each row's error: empty, too long, bad status, twice in the list,
 * already there. The server runs this on what the sheet sends.
 */
export function checkUnitRows(
  rows: { line: number; unit_number: string; status: BulkUnitStatus | null }[],
  existing: readonly string[]
): BulkUnitRow[] {
  const have = new Set(existing.map(unitKey));
  const firstLine = new Map<string, number>();
  return rows.map((r) => {
    const unit_number = String(r.unit_number ?? "").trim();
    const key = unitKey(unit_number);
    let error: string | null = null;
    if (!key) error = "Unit number is missing.";
    else if (unit_number.length > MAX_UNIT_NUMBER_LENGTH) {
      error = `Unit number is longer than ${MAX_UNIT_NUMBER_LENGTH} characters.`;
    } else if (r.status === null) error = "Status must be active or inactive.";
    else if (firstLine.has(key)) error = `Listed twice (also line ${firstLine.get(key)}).`;
    else if (have.has(key)) error = `Unit ${unit_number} already exists.`;
    if (key && !firstLine.has(key)) firstLine.set(key, r.line);
    return { line: r.line, unit_number, status: r.status ?? "active", error };
  });
}

export function unitsFromPattern(
  p: UnitPattern,
  existing: readonly string[] = []
): { rows: BulkUnitRow[]; error: string | null } {
  const { numbers, error } = unitNumbersFromPattern(p);
  if (error) return { rows: [], error };
  const status = p.status ?? "active";
  return { rows: checkUnitRows(numbers.map((n, i) => ({ line: i + 1, unit_number: n, status })), existing), error: null };
}

/**
 * Pasted rows: one unit per line, `number[<tab or comma>status]`. Blank lines
 * are skipped; a first line that reads as a header ("Unit", "Unit number") is
 * skipped too. Line numbers are the pasted lines, so an error points at the
 * line the admin can see.
 */
export function unitsFromRows(text: string, existing: readonly string[] = []): BulkUnitRow[] {
  const lines = String(text ?? "").split(/\r?\n/);
  const rows: { line: number; unit_number: string; status: BulkUnitStatus | null }[] = [];
  let seenData = false;
  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    const cells = raw.split(raw.includes("\t") ? "\t" : ",").map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
    if (!seenData && HEADER_WORDS.has(cells[0]!.toLowerCase())) return;
    seenData = true;
    rows.push({ line: i + 1, unit_number: cells[0] ?? "", status: parseUnitStatus(cells[1]) });
  });
  return checkUnitRows(rows, existing);
}

export function countRows<T extends { error: string | null }>(rows: readonly T[]) {
  const valid = rows.filter((r) => !r.error).length;
  return { valid, invalid: rows.length - valid };
}
