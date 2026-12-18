/**
 * The bank learner's backfill plan (docs/plan-bank-learner.md 5.1). Pure: rows
 * in, writes and counts out. It teaches memory through the same `learn` the
 * live hooks use (`learnFromRows`), so a second run changes nothing: a row
 * whose `learned` already equals its answer teaches nothing. Counts only: no
 * payee, owner name or amount leaves this module in a report.
 *
 * Relative imports: the script runs outside Nuxt, where `#core` does not resolve.
 */
import { cents } from "../money/charge-corrections";
import { payeeOfRow } from "./payee-key";
import { answerFromLines, directionOf, emptyMemory, learn, memoryFact, type Answer, type Direction, type Memory } from "./payee-memory";

export interface BackfillRow {
  id: string;
  amount: unknown;
  name?: string | null;
  merchant?: string | null;
  payee_key?: string | null;
  learned?: string | null;
  pending?: boolean | null;
  removed_at?: string | null;
  match_kind?: string | null;
  /** The linked expense's category and vendor, when `match_kind` is "expense". */
  expense?: { category?: string | null; vendor?: string | null } | null;
}

/** A confirmed line (a person's), as `answerFromLines` takes it. */
export interface BackfillLine {
  kind: string;
  category?: string | null;
  vendorId?: string | null;
  fundId?: string | null;
}

export interface MemoryRecord {
  id?: string;
  memory: Memory;
  label?: string | null;
  /** The record's direction and payee key, for a new one. */
  direction: Direction;
  payeeKey: string;
}

/** What a person already said about a row: its confirmed lines, else its feed match. */
export function answerOfRow(row: BackfillRow, lines: readonly BackfillLine[] | undefined): Answer | null {
  if (lines?.length) return answerFromLines(lines);
  if (row.match_kind === "ignored") return { kind: "not_ours", category: null, vendor: null, fund: null };
  if (row.match_kind === "expense" && row.expense) return { kind: "expense", category: row.expense.category ?? null, vendor: row.expense.vendor ?? null, fund: null };
  return null;
}

export interface Counts {
  rows: number;
  /** Pending rows: left alone (their name can still change). */
  pending: number;
  /** Rows that name no one or have no amount direction: no key, no memory. */
  noKey: number;
  /** Rows that get `payee_key` stamped now. */
  keyed: number;
  /** Rows that already carried a key. */
  alreadyKeyed: number;
  /** Rows with a person's answer that teach memory now. */
  taught: number;
  /** Rows whose `learned` already says what they say. */
  upToDate: number;
  /** Distinct payee keys across keyed rows. */
  keys: number;
  memoryNew: number;
  memoryUpdated: number;
  /** Waiting rows (no match, no lines) a suggestion from memory would now cover. */
  coveredRows: number;
  coveredStrong: number;
}

export interface Plan {
  rowWrites: Array<{ id: string; payee_key?: string; learned?: string | null }>;
  memoryCreates: Array<Record<string, unknown>>;
  memoryUpdates: Array<Record<string, unknown>>;
  counts: Counts;
}

/** Plan one community's backfill. `stored` is its memory by `memoryKey`. Never mutates its inputs. */
export function planBackfill(args: {
  orgId: string;
  rows: readonly BackfillRow[];
  lines: ReadonlyMap<string, readonly BackfillLine[]>;
  stored: ReadonlyMap<string, MemoryRecord>;
  at: string;
}): Plan {
  const { orgId, rows, lines, stored, at } = args;
  const counts: Counts = { rows: rows.length, pending: 0, noKey: 0, keyed: 0, alreadyKeyed: 0, taught: 0, upToDate: 0, keys: 0, memoryNew: 0, memoryUpdated: 0, coveredRows: 0, coveredStrong: 0 };
  const memories = new Map<string, MemoryRecord>([...stored].map(([k, v]) => [k, v]));
  const touched = new Set<string>();
  const labels = new Map<string, string>();
  const rowWrites: Plan["rowWrites"] = [];
  const seen = new Set<string>();
  const waiting: Array<{ key: string; direction: Direction }> = [];

  for (const row of rows) {
    if (row.pending) {
      counts.pending++;
      continue;
    }
    const payee = row.payee_key ? { key: row.payee_key, label: payeeOfRow(row).label } : payeeOfRow(row);
    const direction = directionOf(cents(row.amount));
    if (!payee.key || !direction) {
      counts.noKey++;
      continue;
    }
    const key = `${orgId}:${direction}:${payee.key}`;
    seen.add(key);
    const write: Plan["rowWrites"][number] = { id: row.id };
    if (row.payee_key) counts.alreadyKeyed++;
    else {
      write.payee_key = payee.key;
      counts.keyed++;
    }

    const answer = row.removed_at ? null : answerOfRow(row, lines.get(row.id));
    if (!answer && !row.learned) {
      if (!row.removed_at && !lines.get(row.id)?.length && (row.match_kind ?? "none") === "none") waiting.push({ key, direction });
    } else {
      const rec = memories.get(key) ?? { memory: emptyMemory(), direction, payeeKey: payee.key };
      const out = learn(rec.memory, row.learned, answer, at);
      if (out.changed) {
        memories.set(key, { ...rec, memory: out.memory });
        touched.add(key);
        if (payee.label) labels.set(key, payee.label);
        write.learned = out.learned;
        counts.taught++;
      } else counts.upToDate++;
    }
    if (write.payee_key !== undefined || write.learned !== undefined) rowWrites.push(write);
  }

  const memoryCreates: Plan["memoryCreates"] = [];
  const memoryUpdates: Plan["memoryUpdates"] = [];
  for (const k of touched) {
    const rec = memories.get(k)!;
    const m = rec.memory;
    const data = { answers: m.answers, total: m.total, last_tagged_at: m.last_tagged_at, last_corrected_at: m.last_corrected_at };
    const was = stored.get(k);
    if (was?.id) {
      memoryUpdates.push({ id: was.id, ...data, ...(labels.has(k) ? { label: labels.get(k) } : {}) });
      counts.memoryUpdated++;
    } else {
      memoryCreates.push({ organization: orgId, payee_key: rec.payeeKey, direction: rec.direction, key: k, label: labels.get(k) ?? null, ...data });
      counts.memoryNew++;
    }
  }

  counts.keys = seen.size;
  for (const w of waiting) {
    const fact = memoryFact(memories.get(w.key)?.memory, w.direction, at);
    if (!fact) continue;
    counts.coveredRows++;
    if (fact.strength === "strong") counts.coveredStrong++;
  }
  return { rowWrites, memoryCreates, memoryUpdates, counts };
}
