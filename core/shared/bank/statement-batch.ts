/**
 * Many monthly PDF statements of one account in one drop
 * (docs/spec-past-books.md §15 PB.10). No Vue and no requests of its own: the
 * caller gives `read` (PB.8's read-pdf, which costs credits) and `importIt`
 * (the import route, which does not).
 *
 *   - Files are read one at a time, oldest first by the date in the file's
 *     name (the statement period is only known once read; the list is shown
 *     and the months are chained by the period the assistant returns).
 *   - A month is read once. Stopping, resuming, fixing and importing never
 *     read it again; a file already filed for this account, or the same file
 *     twice in one drop, is never read at all.
 *   - A month that does not add up stops only that month. A refusal that would
 *     hit every month (no credits, the assistant off, no start date) stops the
 *     batch, leaving the rest unread.
 *   - `balanceGaps` names a month whose opening balance is not the closing
 *     balance of the statement before it.
 */
import { MODEL_TIERS, estimateCredits } from "../ai/credits";

/** About what one month's statement costs to read: a few pages in, its rows out. Shown before starting. */
export const PDF_READ_CREDITS = estimateCredits({ inputTokens: 18_000, outputTokens: 4_000 }, MODEL_TIERS.standard);

export type BatchStatus = "not_read" | "reading" | "imported" | "already" | "fix";

/** What a month's balances and days are, from a reading or from a statement already imported. */
export interface StatementSpan {
  periodStart: string | null;
  periodEnd: string | null;
  opening: number | null;
  closing: number | null;
}

/** The parts of read-pdf's answer the batch decides on. */
export interface BatchReading extends StatementSpan {
  state: string;
  warnings: string[];
  credits?: number;
}

export interface BatchItem<F = unknown, R extends BatchReading = BatchReading> {
  id: number;
  file: F;
  name: string;
  size: number;
  /** The date the file's name carries, when it has one. */
  named: string | null;
  status: BatchStatus;
  /** Why it stands as it does, in words. */
  note: string;
  /** read-pdf's answer. Kept: a month with one is never read again. */
  reading: R | null;
  /** The statement's days and balances, once known. */
  span: StatementSpan | null;
  /** One per month, so a retried Import cannot import twice. */
  clientKey: string;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (y: number, m: number, d: number): string | null =>
  y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;

/** The date in a file name: `20240131-statements-1234-.pdf`, `2024-01.pdf`, `01-31-2024`, `March 2024`. Null when there is none. */
export function fileNameDate(name: string): string | null {
  const s = name.toLowerCase().replace(/\.pdf$/, "");
  let m = /(?<!\d)(20\d{2})[-_. ]?(0[1-9]|1[0-2])(?:[-_. ]?(0[1-9]|[12]\d|3[01]))?(?!\d)/.exec(s);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3] ?? 1));
  m = /(?<!\d)(0?[1-9]|1[0-2])[-_. ](0?[1-9]|[12]\d|3[01])[-_. ](20\d{2})(?!\d)/.exec(s);
  if (m) return iso(Number(m[3]), Number(m[1]), Number(m[2]));
  const word = `(${MONTHS.join("|")})[a-z]*`;
  m = new RegExp(`(?<![a-z])${word}[-_. ]*(20\\d{2})(?!\\d)`).exec(s);
  if (m) return iso(Number(m[2]), MONTHS.indexOf(m[1]!) + 1, 1);
  m = new RegExp(`(?<!\\d)(20\\d{2})[-_. ]*${word}`).exec(s);
  if (m) return iso(Number(m[1]), MONTHS.indexOf(m[2]!) + 1, 1);
  return null;
}

const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** Oldest first: by the statement's period once read, else the date in the file's name, else the name. */
export function inBatchOrder<T extends Pick<BatchItem, "name" | "named" | "span">>(items: readonly T[]): T[] {
  const day = (i: T) => i.span?.periodStart ?? i.named ?? "";
  return items.slice().sort((a, b) => {
    const [x, y] = [day(a), day(b)];
    if (x && y && x !== y) return x < y ? -1 : 1;
    if (!x !== !y) return x ? -1 : 1;
    return byName(a.name, b.name);
  });
}

/** A new batch, oldest first. */
export function batchItems<F extends { name: string; size: number }, R extends BatchReading>(files: readonly F[], newKey: () => string): BatchItem<F, R>[] {
  const items = files.map((file, id): BatchItem<F, R> => ({
    id, file, name: file.name, size: file.size, named: fileNameDate(file.name), status: "not_read", note: "", reading: null, span: null, clientKey: newKey(),
  }));
  return inBatchOrder(items);
}

/** How many of these a run would read (each costs credits). */
export const toRead = (items: readonly BatchItem[]): number => items.filter((i) => i.status === "not_read" && !i.reading).length;

/** A statement this account already holds, as `GET past-books/accounts` answers it. */
export interface FiledStatement extends StatementSpan {
  state: string;
  fileName?: string | null;
  fileSize?: number | null;
}

const filedName = (name: string) => {
  const s = name.replace(/[\\/]/g, "_").slice(0, 200);
  return /\.pdf$/i.test(s) ? s : `${s}.pdf`;
};

/**
 * The files that need no reading: one already imported for this account (the
 * filed statement's name and size), so a batch dropped again after the page
 * was closed reads only what is missing.
 */
export function markFiled(items: readonly BatchItem[], filed: readonly FiledStatement[]): void {
  for (const i of items) {
    if (i.status !== "not_read" || i.reading) continue;
    const match = filed.find((f) => f.state === "imported" && f.fileName === filedName(i.name) && f.fileSize === i.size);
    if (!match) continue;
    i.status = "already";
    i.note = "This file is filed already.";
    i.span = { periodStart: match.periodStart, periodEnd: match.periodEnd, opening: match.opening, closing: match.closing };
  }
}

export interface BatchDeps<F, R extends BatchReading> {
  read(item: BatchItem<F, R>): Promise<R>;
  importIt(item: BatchItem<F, R>): Promise<{ written: number; already: boolean }>;
  /** Asked before each month: a month already being read is finished and imported (its credits are spent). */
  stopped(): boolean;
  /** Words for a refused read or import. */
  explain(e: unknown): string;
}

/** Refusals that would meet every month the same way: no sign-in, no credits, the assistant off or capped, too many requests. */
const stopsBatch = (e: unknown): boolean => [401, 402, 403, 429].includes((e as { statusCode?: number })?.statusCode ?? 0);

/**
 * An import refused for a reason every month would meet (not allowed, or the
 * books are read only here): stop before paying to read more.
 */
const refusesImports = (e: unknown): boolean => {
  const x = e as { statusCode?: number; data?: { data?: { reason?: string } } };
  if (x?.data?.data?.reason === "import_in_progress") return false;
  return [401, 403, 409].includes(x?.statusCode ?? 0);
};

/** Why a reading that cannot import as read needs a person. Empty when it can. */
export function whyFix(reading: BatchReading): string {
  if (reading.state === "does_not_add_up") return "It does not add up.";
  if (reading.state === "unreadable") return "Some rows could not be read.";
  if (reading.state === "needs_balances") return "The opening or closing balance could not be read.";
  if (reading.state === "year_refused") return "A year in it takes no more rows.";
  if (reading.state === "after_start") return "It has rows on or after your books' start.";
  if (reading.state !== "ready") return "It could not be checked.";
  return reading.warnings.includes("mask_differs") ? "Its account number ends in different digits than this account." : "";
}

/** How a month stands once the import route has answered. */
export function settle(item: BatchItem, r: { written: number; already: boolean }): void {
  item.status = r.already || !r.written ? "already" : "imported";
  item.note = r.already ? "Already uploaded." : r.written ? `${r.written} ${r.written === 1 ? "row" : "rows"} imported.` : "Its rows were here already. Kept as proof.";
}

/**
 * The same file twice in one drop (the same bytes): the second is never read.
 * `bytesOf` is asked only for files of the same size.
 */
export async function markTwins<F>(items: readonly BatchItem<F>[], bytesOf: (file: F) => Promise<ArrayBuffer>): Promise<void> {
  const seen: Array<{ item: BatchItem<F>; bytes?: Uint8Array }> = [];
  for (const item of items) {
    if (item.status !== "not_read" || item.reading) continue;
    let mine: Uint8Array | undefined;
    for (const other of seen) {
      if (other.item.size !== item.size) continue;
      mine ??= new Uint8Array(await bytesOf(item.file));
      other.bytes ??= new Uint8Array(await bytesOf(other.item.file));
      const theirs = other.bytes;
      if (mine.length === theirs.length && mine.every((b, i) => b === theirs[i])) {
        item.status = "already";
        item.note = `The same file as ${other.item.name}.`;
        break;
      }
    }
    if (item.status === "not_read") seen.push({ item, bytes: mine });
  }
}

/**
 * Read and import every month not read yet, in the batch's order. Answers why
 * the batch stopped early, or "" when it did not.
 */
export async function runBatch<F, R extends BatchReading>(items: readonly BatchItem<F, R>[], deps: BatchDeps<F, R>): Promise<string> {
  for (const item of items) {
    if (item.status !== "not_read") continue;
    if (deps.stopped()) return "";
    if (!item.reading) {
      item.status = "reading";
      item.note = "";
      try {
        item.reading = await deps.read(item);
      } catch (e) {
        item.status = "not_read";
        const why = deps.explain(e);
        if (stopsBatch(e)) return why;
        item.note = why;
        continue;
      }
      const { periodStart, periodEnd, opening, closing } = item.reading;
      item.span = { periodStart, periodEnd, opening, closing };
    }
    if (item.reading.state === "no_start") {
      item.status = "not_read";
      return "Set your books' start date first, then carry on. This month is not read again.";
    }
    const why = whyFix(item.reading);
    if (why) {
      item.status = "fix";
      item.note = why;
      continue;
    }
    try {
      settle(item, await deps.importIt(item));
    } catch (e) {
      // Read and kept: Fix imports it without reading again.
      item.status = "fix";
      item.note = deps.explain(e);
      if (refusesImports(e)) return item.note;
    }
  }
  return "";
}

export interface BalanceGap {
  periodStart: string;
  opening: number;
  previousEnd: string;
  previousClosing: number;
}

const cents = (n: number) => Math.round(n * 100);

/**
 * Where the chain of statements breaks: a statement whose opening balance is
 * not the closing balance of the one before it (a month is missing, or one was
 * misread). Only breaks next to a month of this drop are named. A statement
 * overlapped by a longer one (a QFX over several months) is not compared.
 */
export function balanceGaps(dropped: readonly StatementSpan[], filed: readonly FiledStatement[]): BalanceGap[] {
  const key = (s: StatementSpan) => `${s.periodStart}|${s.periodEnd}`;
  const all = new Map<string, StatementSpan & { dropped: boolean }>();
  for (const f of filed) if (f.state === "imported") all.set(key(f), { ...f, dropped: false });
  for (const s of dropped) all.set(key(s), { ...s, dropped: true });
  const spans = [...all.values()].filter((s) => s.periodStart && s.periodEnd);
  const out: BalanceGap[] = [];
  for (const s of spans.slice().sort((a, b) => (a.periodStart! < b.periodStart! ? -1 : 1))) {
    if (s.opening == null) continue;
    if (spans.some((o) => o !== s && o.periodStart! < s.periodStart! && o.periodEnd! >= s.periodStart!)) continue;
    const before = spans.filter((o) => o.periodEnd! < s.periodStart!);
    if (!before.length) continue;
    const end = before.reduce((a, o) => (o.periodEnd! > a ? o.periodEnd! : a), "");
    const prev = before.filter((o) => o.periodEnd === end);
    // Two statements ending the same day: the chain holds if either closes where this one opens.
    if (prev.some((o) => o.closing == null || cents(o.closing) === cents(s.opening!))) continue;
    if (!s.dropped && !prev.some((o) => o.dropped)) continue;
    out.push({ periodStart: s.periodStart!, opening: s.opening, previousEnd: end, previousClosing: prev[0]!.closing! });
  }
  return out;
}
