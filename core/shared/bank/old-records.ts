/**
 * Compare with the old treasurer's records (docs/spec-past-books.md §8, plan
 * §2.3a). Pure, in cents. The old records are totals per home with no dates:
 * they are parsed, matched to homes, and set beside what the labelled bank
 * rows show. Nothing here changes a label or a figure.
 *
 * The bank side is cash by arrival: confirmed `owner_payment` and `paid_ahead`
 * lines of rows dated in the covered years (P8).
 */
import { fiscalYearOf } from "../finance/reports";
import { homeKey } from "../money/paid-ahead";
import { parseCsv, parseMoney, shortDay } from "./statement-import";
import { addTo, figure, unlabelledCents, type Figure, type PastBankRow } from "./past-summary";

// ── What is stored (§8.1) ───────────────────────────────────────────────────

export interface OldRow {
  home: string;
  unitId: string | null;
  paidCents: number;
  duesCents: number | null;
  assessmentCents: number | null;
}

export interface OldRecords {
  covers: number[];
  enteredBy: string | null;
  enteredAt: string;
  file: string | null;
  rows: OldRow[];
  /** Homes typed that no unit matches. */
  unmatched: string[];
}

export function oldRecordsOf(v: unknown): OldRecords | null {
  const o = v as Partial<OldRecords> | null | undefined;
  if (!o || !Array.isArray(o.rows) || !Array.isArray(o.covers) || !o.covers.length) return null;
  return {
    covers: o.covers.map(Number),
    enteredBy: o.enteredBy ?? null,
    enteredAt: o.enteredAt ?? "",
    file: o.file ?? null,
    rows: o.rows,
    unmatched: Array.isArray(o.unmatched) ? o.unmatched : [],
  };
}

// ── Parsing and matching ────────────────────────────────────────────────────

export const MAX_OLD_ROWS = 2000;

export interface ParsedOldRecords {
  rows: Array<Omit<OldRow, "unitId">>;
  /** Lines that could not be read, 1-based as pasted. */
  problems: Array<{ line: number; text: string; problem: string }>;
}

type Col = "home" | "paid" | "dues" | "assessment";

const HEADINGS: Array<[Col, RegExp]> = [
  ["dues", /dues/i],
  ["assessment", /assess/i],
  ["paid", /total|paid|amount/i],
  ["home", /home|unit|lot|apt|address/i],
];

/** Tab-separated as a spreadsheet pastes, else CSV. */
function cellsOf(text: string): string[][] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  return lines.some((l) => l.includes("\t")) ? lines.map((l) => l.split("\t")) : parseCsv(text.replace(/^\uFEFF/, ""));
}

/**
 * Home, total, and optionally dues and assessment. A header row names the
 * columns; without one they are read in that order. A total line is left out,
 * and a home with no total takes dues plus assessment.
 */
export function parseOldRecords(text: string): ParsedOldRecords {
  const out: ParsedOldRecords = { rows: [], problems: [] };
  let at: Partial<Record<Col, number>> = { home: 0, paid: 1, dues: 2, assessment: 3 };
  let first = true;
  const seen = new Map<string, number>();
  cellsOf(text).forEach((cells, i) => {
    const line = i + 1;
    if (!cells.some((c) => c.trim())) return;
    if (first) {
      first = false;
      // A header has no figure in it.
      if (!cells.slice(1).some((c) => Number.isFinite(parseMoney(c) ?? Number.NaN))) {
        const named: Partial<Record<Col, number>> = {};
        cells.forEach((c, n) => {
          const hit = HEADINGS.find(([key, re]) => named[key] === undefined && re.test(c));
          if (hit) named[hit[0]] = n;
        });
        if (named.paid !== undefined || named.dues !== undefined) {
          at = { ...named, home: named.home ?? 0 };
          return;
        }
      }
    }
    const cell = (k: Col) => (at[k] === undefined ? "" : (cells[at[k]!] ?? "").trim());
    const home = cell("home");
    if (/^(grand )?total/i.test(home)) return;
    const money = (k: Col) => (cell(k) ? parseMoney(cell(k)) : null);
    const [paid, dues, assessment] = [money("paid"), money("dues"), money("assessment")];
    const bad = (problem: string) => out.problems.push({ line, text: cells.join(", ").slice(0, 80), problem });
    if (!home) return void bad("No home named.");
    if ([paid, dues, assessment].some((v) => v != null && (!Number.isInteger(v) || v < 0))) return void bad("Not an amount.");
    const total = paid ?? (dues != null || assessment != null ? (dues ?? 0) + (assessment ?? 0) : null);
    if (total == null) return void bad("No amount.");
    const key = homeKey(home);
    if (seen.has(key)) return void bad(`${home} is already on line ${seen.get(key)}.`);
    seen.set(key, line);
    out.rows.push({ home, paidCents: total, duesCents: dues, assessmentCents: assessment });
  });
  if (out.rows.length > MAX_OLD_ROWS) out.problems.push({ line: 0, text: "", problem: `At most ${MAX_OLD_ROWS} homes.` });
  return out;
}

/** Matches by PB.A's home key; the unmatched keep their totals and are listed. */
export function matchHomes(rows: ParsedOldRecords["rows"], units: ReadonlyArray<{ id: string; unitNumber: string }>): Pick<OldRecords, "rows" | "unmatched"> {
  const byKey = new Map(units.map((u) => [homeKey(u.unitNumber), u.id]));
  const matched = rows.map((r) => ({ ...r, unitId: byKey.get(homeKey(r.home)) ?? null }));
  return { rows: matched, unmatched: matched.filter((r) => !r.unitId).map((r) => r.home) };
}

// ── The comparison (§8.2) ───────────────────────────────────────────────────

export type CompareReason = "agrees" | "elsewhere" | "not_shown" | "not_in_old" | "no_deposits" | "only_bank" | "unmatched";

export interface CompareHome {
  unitId: string | null;
  label: string;
  /** Null when the old records do not list the home. */
  oldCents: number | null;
  bank: Figure;
  /** bank − old. */
  differenceCents: number;
  reason: CompareReason;
  words: string;
  /** The one payment that may explain a shortfall. */
  clue: { id: string; date: string; cents: number } | null;
  /** Dues and assessment side by side, where the old records split them. */
  split: null | {
    oldDuesCents: number | null;
    oldAssessmentCents: number | null;
    /** Null while a payment of this home names no category. */
    bankDuesCents: number | null;
    bankAssessmentCents: number | null;
    forAccountant: boolean;
  };
}

export interface Comparison {
  covers: number[];
  homes: CompareHome[];
  agree: number;
  differ: number;
  oldTotalCents: number;
  labelled: Figure;
  notLabelled: Figure;
}

const WORDS: Record<CompareReason, string> = {
  agrees: "Agrees",
  elsewhere: "One payment may be labelled to another home or not yet labelled",
  not_shown: "Money in the old records that the labelled bank rows do not show",
  not_in_old: "A deposit not in the old records",
  no_deposits: "No deposits labelled to this home",
  only_bank: "Not in the old records",
  unmatched: "No home by this name",
};

const OWNER_KINDS = new Set(["owner_payment", "paid_ahead"]);

export function compareOldRecords(input: {
  records: Pick<OldRecords, "covers" | "rows">;
  rows: readonly PastBankRow[];
  startMonth: number;
  units: ReadonlyArray<{ id: string; label: string }>;
}): Comparison {
  const covers = new Set(input.records.covers);
  const rows = input.rows.filter((r) => covers.has(fiscalYearOf(r.date, input.startMonth))).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const bank = new Map<string, Figure>();
  const split = new Map<string, { dues: number; assessment: number; unsplit: boolean }>();
  const labelled = figure();
  const notLabelled = figure();
  for (const r of rows) {
    for (const l of r.lines) {
      if (!l.confirmed || !OWNER_KINDS.has(l.kind) || !l.unitId) continue;
      if (!bank.has(l.unitId)) bank.set(l.unitId, figure());
      addTo(bank.get(l.unitId)!, r.id, l.cents);
      addTo(labelled, r.id, l.cents);
      const s = split.get(l.unitId) ?? { dues: 0, assessment: 0, unsplit: false };
      if (l.category === "dues") s.dues += l.cents;
      else if (l.category === "assessment") s.assessment += l.cents;
      else s.unsplit = true;
      split.set(l.unitId, s);
    }
    const open = unlabelledCents(r);
    if (open > 0) addTo(notLabelled, r.id, open);
  }

  const old = new Map(input.records.rows.filter((r) => r.unitId).map((r) => [r.unitId!, r]));
  const bankOf = (unitId: string) => bank.get(unitId) ?? figure();
  const differenceOf = (unitId: string) => bankOf(unitId).cents - (old.get(unitId)?.paidCents ?? 0);

  /** An unlabelled deposit of the shortfall, else one labelled to a home that shows at least that much too much. */
  function clueFor(unitId: string, short: number): CompareHome["clue"] {
    for (const r of rows) if (r.cents > 0 && unlabelledCents(r) === short) return { id: r.id, date: r.date, cents: short };
    for (const r of rows) {
      const hit = r.lines.find((l) => l.confirmed && OWNER_KINDS.has(l.kind) && l.unitId && l.unitId !== unitId && l.cents === short && differenceOf(l.unitId) >= short);
      if (hit) return { id: r.id, date: r.date, cents: short };
    }
    return null;
  }

  const homes: CompareHome[] = [];
  for (const unit of input.units) {
    const was = old.get(unit.id);
    const shows = bankOf(unit.id);
    if (!was && !shows.cents) continue;
    const difference = differenceOf(unit.id);
    let reason: CompareReason;
    let clue: CompareHome["clue"] = null;
    if (!was) reason = "only_bank";
    else if (!difference) reason = "agrees";
    else if (difference > 0) reason = "not_in_old";
    else {
      clue = clueFor(unit.id, -difference);
      reason = clue ? "elsewhere" : shows.cents ? "not_shown" : "no_deposits";
    }
    const parts = split.get(unit.id);
    let compared: CompareHome["split"] = null;
    if (was && (was.duesCents != null || was.assessmentCents != null)) {
      const known = !parts?.unsplit;
      const bankDues = known ? (parts?.dues ?? 0) : null;
      const bankAssessment = known ? (parts?.assessment ?? 0) : null;
      compared = {
        oldDuesCents: was.duesCents,
        oldAssessmentCents: was.assessmentCents,
        bankDuesCents: bankDues,
        bankAssessmentCents: bankAssessment,
        forAccountant:
          known && ((was.duesCents != null && was.duesCents !== bankDues) || (was.assessmentCents != null && was.assessmentCents !== bankAssessment)),
      };
    }
    homes.push({
      unitId: unit.id,
      label: unit.label,
      oldCents: was?.paidCents ?? null,
      bank: shows,
      differenceCents: difference,
      reason,
      words: clue ? `${WORDS.elsewhere} (${(clue.cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })} on ${shortDay(clue.date)})` : WORDS[reason],
      clue,
      split: compared,
    });
  }
  for (const r of input.records.rows.filter((r) => !r.unitId)) {
    homes.push({ unitId: null, label: r.home, oldCents: r.paidCents, bank: figure(), differenceCents: -r.paidCents, reason: "unmatched", words: WORDS.unmatched, clue: null, split: null });
  }

  return {
    covers: [...input.records.covers].sort((a, b) => a - b),
    homes,
    agree: homes.filter((h) => h.reason === "agrees").length,
    differ: homes.filter((h) => h.reason !== "agrees" && h.reason !== "unmatched").length,
    oldTotalCents: input.records.rows.reduce((s, r) => s + r.paidCents, 0),
    labelled,
    notLabelled,
  };
}

/** "Compared with the treasurer's records: 32 agree, 4 differ." */
export function comparisonSentence(c: Pick<Comparison, "agree" | "differ" | "homes">): string {
  const unmatched = c.homes.filter((h) => h.reason === "unmatched").length;
  return `Compared with the treasurer's records: ${c.agree} ${c.agree === 1 ? "agrees" : "agree"}, ${c.differ} ${c.differ === 1 ? "differs" : "differ"}${
    unmatched ? `, ${unmatched} not matched to a home` : ""
  }.`;
}
