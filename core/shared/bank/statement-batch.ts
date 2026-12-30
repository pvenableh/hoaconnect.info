/**
 * Many monthly PDF statements in one drop, for every account at once
 * (docs/spec-past-books.md §15 PB.10, docs/plan-bank-pdf-wizard.md). Pure: no
 * Vue and no requests of its own.
 *
 *   - Two runs. `readRun` reads each file once (it costs credits), `importRun`
 *     imports the ones that are ready (it does not).
 *   - A read that may have been charged is never repeated by a run
 *     (`could_not_read`); only the refusals made before the model leave a file
 *     unread. A refusal that every file would meet stops the run.
 *   - A file already filed, or the same file twice, is never read.
 *   - `placeAccount` says which account a statement is of, or what to ask. The
 *     add-up proof cannot catch a wrong account, so it is never guessed.
 *   - `missingSpans` and `balanceGaps` say what is absent and what does not meet.
 */
import { MODEL_TIERS, estimateCredits } from "../ai/credits";

/**
 * About what one busy month's statement costs to read: a few pages in, its
 * rows out (the 2026-12-30 trial averaged about 235 credits, up to about 4,200
 * tokens out). Shown before starting. A free account is metered at cost, so it
 * pays about a quarter of this.
 */
export const PDF_READ_CREDITS = estimateCredits({ inputTokens: 8_000, outputTokens: 3_500 }, MODEL_TIERS.standard);

/** What a month's balances and days are, from a reading or from a statement already imported. */
export interface StatementSpan {
  periodStart: string | null;
  periodEnd: string | null;
  opening: number | null;
  closing: number | null;
}

/** `new` is not read yet. `already` is in Past Years; `twin` is another file of this drop; `could_not_read` may have been charged. */
export type FileStatus = "new" | "reading" | "read" | "could_not_read" | "already" | "twin" | "too_big" | "imported";

export interface StatementFile<F = unknown> {
  id: number;
  file: F;
  name: string;
  size: number;
  /** The date the file's name carries, when it has one. */
  named: string | null;
  status: FileStatus;
  /** Why it stands as it does, in words. */
  note: string;
  /** The statement's days and balances, once known. */
  span: StatementSpan | null;
  /** One per file and account, so a retried Import cannot import twice. */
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
export function inStatementOrder<T extends Pick<StatementFile, "name" | "named" | "span">>(items: readonly T[]): T[] {
  const day = (i: T) => i.span?.periodStart ?? i.named ?? "";
  return items.slice().sort((a, b) => {
    const [x, y] = [day(a), day(b)];
    if (x && y && x !== y) return x < y ? -1 : 1;
    if (!x !== !y) return x ? -1 : 1;
    return byName(a.name, b.name);
  });
}

// ── What needs no reading ───────────────────────────────────────────────────

/** A statement an account already holds, as `GET past-books/accounts` answers it. */
export interface FiledStatement extends StatementSpan {
  state: string;
  account?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
}

const filedName = (name: string) => {
  const s = name.replace(/[\\/]/g, "_").slice(0, 200);
  return /\.pdf$/i.test(s) ? s : `${s}.pdf`;
};

/** The imported statement this file is (the filed name and size), so it is not paid for again. */
export function filedAs<S extends FiledStatement>(item: Pick<StatementFile, "name" | "size">, filed: readonly S[]): S | null {
  return filed.find((f) => f.state === "imported" && f.fileName === filedName(item.name) && f.fileSize === item.size) ?? null;
}

// ── Whose statement it is ───────────────────────────────────────────────────

export interface AccountRef {
  id: string;
  mask: string | null;
}

export type Placement =
  | { accountId: string }
  /** No account has these digits: add one, or choose one. The answer holds for every file with them. */
  | { ask: "no_account"; last4: string }
  /** The person chooses; `start` is the statement's own account when it has one. */
  | { ask: "which"; named: string | null; printed: string | null; start: string }
  /** Nothing to ask until the file is read. */
  | { ask: "later" };

export function placeAccount(input: {
  accounts: readonly AccountRef[];
  /** The account the person chose for this file. */
  chosen?: string | null;
  named: string | null;
  /** Four digits before the extension: they count only when an account has them. */
  tail: string | null;
  /** What the statement prints; `undefined` before it is read. */
  printed?: string | null;
  /** Answers to "no account has these digits" (digits to account), and to a name and statement that disagree (`5129>9129`). */
  answers: Readonly<Record<string, string>>;
}): Placement {
  const { accounts, answers, printed } = input;
  if (input.chosen && accounts.some((a) => a.id === input.chosen)) return { accountId: input.chosen };
  const of = (digits: string) => {
    const answered = accounts.filter((a) => a.id === answers[digits]);
    return answered.length ? answered : accounts.filter((a) => a.mask?.slice(-4) === digits);
  };
  const named = input.named ?? (input.tail && of(input.tail).length ? input.tail : null);
  const fromName = named ? of(named) : [];

  if (printed === undefined) {
    if (named && !fromName.length) return { ask: "no_account", last4: named };
    return fromName.length === 1 ? { accountId: fromName[0]!.id } : { ask: "later" };
  }
  // No digits read: a name that says the account is enough. Four digits before the extension may be a year, so ask.
  if (!printed) return input.named && fromName.length === 1 ? { accountId: fromName[0]!.id } : { ask: "which", named, printed: null, start: fromName.length === 1 ? fromName[0]!.id : "" };
  const fromStatement = of(printed);
  // The name and the statement disagree, unless the name's account is the one the statement prints.
  if (named && named !== printed && !(fromName.length === 1 && fromStatement.some((a) => a.id === fromName[0]!.id))) {
    const confirmed = accounts.find((a) => a.id === answers[`${named}>${printed}`]);
    if (confirmed) return { accountId: confirmed.id };
    // No account ends in the statement's digits: likely misread, so lean to the name's.
    const lean = fromStatement[0] ?? (fromName.length === 1 ? fromName[0] : undefined);
    return { ask: "which", named, printed, start: lean?.id ?? "" };
  }
  if (fromStatement.length === 1) return { accountId: fromStatement[0]!.id };
  if (!fromStatement.length) return { ask: "no_account", last4: printed };
  return { ask: "which", named, printed, start: "" };
}

// ── The two runs ────────────────────────────────────────────────────────────

const statusOf = (e: unknown): number => (e as { statusCode?: number })?.statusCode ?? 0;
const dataOf = (e: unknown): { reason?: string; code?: string } => (e as { data?: { data?: { reason?: string; code?: string } } })?.data?.data ?? {};

/** A read refused before the model was asked: the file is still unread and free to read later. */
export const leftUnread = (e: unknown): boolean => [400, 401, 402, 403, 409, 413, 429].includes(statusOf(e));

/** A refusal every file would meet: sign-in, credits, the assistant, the books, full storage, too many requests. */
const stopsReads = (e: unknown): boolean => [401, 402, 403, 409, 429].includes(statusOf(e)) || dataOf(e).code === "storage_full";

/** An import refusal about one month only: the rest carry on. */
const ONE_MONTH = ["import_in_progress", "year_refused", "month_shared", "key_used"];

/** Refusals every month would meet, and no answer at all (the next one would likely get none either). */
export const stopsImports = (e: unknown): boolean => {
  const status = statusOf(e);
  if (!status || [401, 402, 403, 429].includes(status) || dataOf(e).code === "storage_full") return true;
  return status === 409 && !ONE_MONTH.includes(dataOf(e).reason ?? "");
};

export interface RunDeps<T> {
  /** Asked before each file: one already being sent is finished (a read's credits are spent). */
  stopped(): boolean;
  /** Words for a refusal or a failure. */
  explain(e: unknown): string;
  step(item: T): Promise<void>;
}

/** Read every file not read yet, in the order given. Answers why the run stopped early, or "". */
export async function readRun<T extends Pick<StatementFile, "status" | "note">>(items: readonly T[], deps: RunDeps<T>): Promise<string> {
  for (const item of items) {
    if (item.status !== "new") continue;
    if (deps.stopped()) return "";
    item.status = "reading";
    item.note = "";
    try {
      await deps.step(item);
      item.status = "read";
    } catch (e) {
      item.note = deps.explain(e);
      if (leftUnread(e)) {
        item.status = "new";
        if (stopsReads(e)) return item.note;
      } else {
        // It may have been charged: only the person asks for it again.
        item.status = "could_not_read";
        if (!statusOf(e)) return item.note;
      }
    }
  }
  return "";
}

/** Import the ones given, in order. A refusal about one month goes to `refused` and the rest carry on. */
export async function importRun<T>(items: readonly T[], deps: RunDeps<T> & { refused(item: T, e: unknown): void }): Promise<string> {
  for (const item of items) {
    if (deps.stopped()) return "";
    try {
      await deps.step(item);
    } catch (e) {
      deps.refused(item, e);
      if (stopsImports(e)) return deps.explain(e);
    }
  }
  return "";
}

// ── What is missing, and what does not meet ─────────────────────────────────

const DAY = 86_400_000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
/** Statements often end on the last business day, so a few days between two is no gap. */
const GAP_DAYS = 7;

/** More than 7 days between one statement's end and the next one's start. */
export function missingSpans(spans: ReadonlyArray<Pick<StatementSpan, "periodStart" | "periodEnd">>): Array<{ from: string; to: string }> {
  const sorted = spans.filter((s) => s.periodStart && s.periodEnd).sort((a, b) => (a.periodStart! < b.periodStart! ? -1 : 1));
  const out: Array<{ from: string; to: string }> = [];
  let end = "";
  for (const s of sorted) {
    if (end && (at(s.periodStart!) - at(end)) / DAY > GAP_DAYS) out.push({ from: dayOf(at(end) + DAY), to: dayOf(at(s.periodStart!) - DAY) });
    if (s.periodEnd! > end) end = s.periodEnd!;
  }
  return out;
}

/** The months (YYYY-MM) more than half inside `from`…`to`. */
export function monthsMostlyIn(from: string, to: string): string[] {
  const out: string[] = [];
  const month = new Date(at(`${from.slice(0, 7)}-01`));
  while (dayOf(month.getTime()) <= to) {
    const first = month.getTime();
    month.setUTCMonth(month.getUTCMonth() + 1);
    const days = (month.getTime() - first) / DAY;
    const inside = (Math.min(at(to) + DAY, month.getTime()) - Math.max(at(from), first)) / DAY;
    if (inside > days / 2) out.push(dayOf(first).slice(0, 7));
  }
  return out;
}

/** The months a statement is the statement of: the month it ends in, and any it mostly covers. */
export function monthsOf(s: Pick<StatementSpan, "periodStart" | "periodEnd">): string[] {
  if (!s.periodEnd) return [];
  return [...new Set([...monthsMostlyIn(s.periodStart ?? s.periodEnd, s.periodEnd), s.periodEnd.slice(0, 7)])].sort();
}

/** Every month (YYYY-MM) from `from` to `to`. */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  const month = new Date(at(`${from}-01`));
  while (dayOf(month.getTime()).slice(0, 7) <= to) {
    out.push(dayOf(month.getTime()).slice(0, 7));
    month.setUTCMonth(month.getUTCMonth() + 1);
  }
  return out;
}

export interface BalanceGap {
  periodStart: string;
  periodEnd: string;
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
    out.push({ periodStart: s.periodStart!, periodEnd: s.periodEnd!, opening: s.opening, previousEnd: end, previousClosing: prev[0]!.closing! });
  }
  return out;
}
