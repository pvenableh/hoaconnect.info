/**
 * A reference ledger: history from the community's old system (a PayHOA
 * export, a spreadsheet), one row per home, date, description, charged, paid
 * (docs/spec-past-books.md §8.4, plan §2.7, package PB.7a). Pure.
 *
 * It is shown to owners as their earlier records and feeds nothing else: no
 * fund figure, no adjustment, no brought-forward proposal. A fiscal year has
 * one source, so a year it touches may not be a bank-statements year.
 */
import { homeKey } from "../money/paid-ahead";
import { parseCsv, parseMoney, parseStatementDate } from "./statement-import";

export const MAX_REFERENCE_ROWS = 5000;
export const DESCRIPTION_MAX = 500;

export interface ReferenceRow {
  /** 1-based line of the file. */
  line: number;
  home: string;
  date: string;
  description: string;
  chargedCents: number;
  paidCents: number;
}

export interface ParsedReference {
  rows: ReferenceRow[];
  problems: Array<{ line: number; problem: string }>;
}

type Col = "home" | "date" | "description" | "charged" | "paid";

const HEADINGS: Array<[Col, RegExp]> = [
  ["date", /date/i],
  ["charged", /charge|billed|debit|amount due/i],
  ["paid", /paid|payment|credit|received/i],
  ["description", /desc|memo|detail|item|type/i],
  ["home", /home|unit|lot|apt|address|property/i],
];

function cellsOf(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r\n|\r|\n/);
  return lines.some((l) => l.includes("\t")) ? lines.map((l) => l.split("\t")) : parseCsv(clean);
}

/** A date as YYYY-MM-DD in any of the forms a statement uses; null when it is not one. */
export function referenceDate(raw: string): string | null {
  return parseStatementDate(raw, "YYYY-MM-DD") ?? parseStatementDate(raw, "MM/DD/YYYY") ?? parseStatementDate(raw, "M/D/YY");
}

/**
 * Home, date, description, charged, paid. A header row names the columns;
 * without one they are read in that order. Empty money cells read as 0; a row
 * with neither is left out as a problem.
 */
export function parseReferenceLedger(text: string): ParsedReference {
  const out: ParsedReference = { rows: [], problems: [] };
  let at: Partial<Record<Col, number>> = { home: 0, date: 1, description: 2, charged: 3, paid: 4 };
  let first = true;
  cellsOf(text).forEach((cells, i) => {
    const line = i + 1;
    if (!cells.some((c) => c.trim())) return;
    if (first) {
      first = false;
      if (!cells.some((c) => referenceDate(c.trim()))) {
        const named: Partial<Record<Col, number>> = {};
        cells.forEach((c, n) => {
          const hit = HEADINGS.find(([key, re]) => named[key] === undefined && re.test(c));
          if (hit) named[hit[0]] = n;
        });
        if (named.date !== undefined && named.home !== undefined) {
          at = named;
          return;
        }
      }
    }
    const cell = (k: Col) => (at[k] === undefined ? "" : (cells[at[k]!] ?? "").trim());
    const bad = (problem: string) => void out.problems.push({ line, problem });
    const home = cell("home");
    // A total line, wherever its word sits.
    if (cells.some((c) => /^(grand )?totals?\b/i.test(c.trim())) && !referenceDate(cell("date"))) return;
    if (!home) return bad("No home named.");
    const date = referenceDate(cell("date"));
    if (!date) return bad("No date, or not a date.");
    const charged = cell("charged") ? parseMoney(cell("charged")) : 0;
    const paid = cell("paid") ? parseMoney(cell("paid")) : 0;
    if (charged == null || paid == null || !Number.isFinite(charged) || !Number.isFinite(paid)) return bad("Not an amount.");
    if (!charged && !paid) return bad("No amount charged or paid.");
    out.rows.push({ line, home, date, description: cell("description").slice(0, DESCRIPTION_MAX), chargedCents: charged, paidCents: paid });
  });
  if (out.rows.length > MAX_REFERENCE_ROWS) out.problems.push({ line: 0, problem: `At most ${MAX_REFERENCE_ROWS.toLocaleString("en-US")} rows at a time.` });
  return out;
}

/** Each row's home by PB.A's home key; the homes not found, named once each. */
export function matchReferenceHomes(rows: readonly ReferenceRow[], units: ReadonlyArray<{ id: string; unitNumber: string }>) {
  const byKey = new Map(units.map((u) => [homeKey(u.unitNumber), u.id]));
  const matched = rows.map((r) => ({ ...r, unitId: byKey.get(homeKey(r.home)) ?? null }));
  return { rows: matched, unmatched: [...new Set(matched.filter((r) => !r.unitId).map((r) => r.home))] };
}
