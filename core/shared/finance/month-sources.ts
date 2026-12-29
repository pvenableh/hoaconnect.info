/**
 * Where each month's money comes from, and whether the balances meet between
 * months (docs/spec-finance-year-parts.md §2). A month has exactly one source:
 *
 *   typed       the board typed it
 *   recorded    money recorded in HOA Connect
 *   statements  Past Years bank statements
 *   none        "No records"
 *   null        the month has not begun: no source, and not a gap
 *
 * A gap compares what one month ended with to what the next began with, for
 * all funds. It is information: it changes no figure.
 *
 * Pure: no Directus, no clock.
 */
import { balanceAt, type PastStatement } from "../bank/past-summary";
import { fiscalYearRange } from "./reports";

export type MonthSource = "typed" | "recorded" | "statements" | "none";

export interface MonthFacts {
  /** The community's calendar day, YYYY-MM-DD. */
  today: string;
  /** The books' start (`booksStartFrom`); a saved draft is enough. */
  start: string | null;
  /** False at the Records level: a month is then recorded only when it has a counted row. */
  recordsExpenses: boolean;
  /** Months the board typed and has not set aside. */
  typed: ReadonlySet<string>;
  /** Months with a recorded row the page counts, whatever fund is viewed. */
  recorded: ReadonlySet<string>;
  /** Months Past Years has records for, and whether owners see them. Owners are given only shared ones. */
  statements: ReadonlyMap<string, boolean>;
}

/** The one source of a "YYYY-MM" month (§2.1). */
export function monthSourceOf(f: MonthFacts): (month: string) => MonthSource | null {
  const thisMonth = f.today.slice(0, 7);
  const start = f.start?.slice(0, 7) ?? null;
  // With no start date the books run from the first recorded row.
  const from = start ?? [...f.recorded].sort()[0] ?? null;
  return (month) => {
    if (f.typed.has(month)) return "typed";
    if (month > thisMonth) return null;
    const counted = f.recorded.has(month);
    if (from && month >= from) {
      if (f.recordsExpenses || counted) return "recorded";
      if (start) return "none";
    }
    // Before the start: what owners read comes first, so the board reads the same source for it.
    const shared = f.statements.get(month);
    if (shared) return "statements";
    if (counted) return "recorded";
    return shared === false ? "statements" : "none";
  };
}

export const shiftMonth = (month: string, by: number): string => {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};

/** A `past_years` row's sharing. `shared_through` empty on a shared year: every month before the books' start. */
export interface SharedYear {
  year: unknown;
  shared_at?: unknown;
  unshared_at?: unknown;
  shared_through?: unknown;
}

/**
 * The months of a past year owners see, which no write may change (§4.2): from
 * the fiscal year's first month through `shared_through`, before the books'
 * start. It includes months before the first with records, so nothing can add
 * a new first month. Empty while the year is not shared.
 */
export function lockedMonthsOf(y: SharedYear, startMonth: number, start: string | null): string[] {
  if (!y.shared_at || y.unshared_at) return [];
  const first = fiscalYearRange(Number(y.year), startMonth).start.slice(0, 7);
  const through = y.shared_through ? String(y.shared_through) : null;
  return Array.from({ length: 12 }, (_, i) => shiftMonth(first, i)).filter((m) => (!start || m < start.slice(0, 7)) && (!through || m <= through));
}

/** The months owners read from Past Years, over every year given. */
export const sharedMonthsOf = (years: readonly SharedYear[], startMonth: number, start: string | null): Set<string> => new Set(years.flatMap((y) => lockedMonthsOf(y, startMonth, start)));

/** Months a statement covers, as Past Years counts them: every month it touches. */
export function monthsCovered(s: Pick<PastStatement, "start" | "end">): string[] {
  const out: string[] = [];
  for (let m = s.start.slice(0, 7); m <= s.end.slice(0, 7); m = shiftMonth(m, 1)) out.push(m);
  return out;
}

// ── Gaps between month-end balances (§2.4) ──────────────────────────────────

export type GapReason = "no_statement" | "books_not_open" | "quickbooks" | "no_records";

export interface MonthGap {
  /** The two months, "YYYY-MM". */
  from: string;
  to: string;
  kind: "different" | "unknown";
  /** Dollars. Null when unknown, and for an owner while a fund is hidden from owners. */
  endedWith: number | null;
  beganWith: number | null;
  /** The size of the gap, never negative. */
  difference: number | null;
  /** At the books' start, checks and deposits that had not reached the bank account for all of it. */
  explained: boolean;
  /** Why the two cannot be compared, and the month whose balance is not known. */
  reason: GapReason | null;
  reasonMonth: string | null;
}

/** What the balances are worked out from. */
export interface BalanceFacts {
  /** Typed months, cents. */
  typed: ReadonlyMap<string, { closingCents: number; inCents: number; outCents: number }>;
  statements: readonly PastStatement[];
  /** Every past bank row, whatever year. */
  rows: ReadonlyArray<{ accountId: string | null; date: string; cents: number }>;
  books: BooksOpening | null;
  quickbooksLeads: boolean;
  /** Every counted recorded entry, money out negative, in every fund and month. */
  recorded: ReadonlyArray<{ date: string; cents: number }>;
}

export interface BooksOpening {
  open: boolean;
  startDate: string | null;
  /** `statementTotalNow`. */
  totalCents: number;
  unclearedCents: number;
  inTransitCents: number;
}

type Balance = { cents: number } | { unknown: GapReason };

function statementsBalance(f: BalanceFacts, day: string): Balance {
  const accounts = new Set([...f.rows.map((r) => r.accountId), ...f.statements.map((s) => s.accountId)]);
  let cents = 0;
  for (const id of accounts) {
    const held = balanceAt(f.statements.filter((s) => s.accountId === id), f.rows.filter((r) => r.accountId === id), day);
    if (held == null) return { unknown: "no_statement" };
    cents += held;
  }
  return accounts.size ? { cents } : { unknown: "no_statement" };
}

function recordedBalance(f: BalanceFacts, day: string): Balance {
  if (f.quickbooksLeads) return { unknown: "quickbooks" };
  const start = f.books?.startDate;
  if (!f.books?.open || !start || day < start) return { unknown: "books_not_open" };
  return { cents: f.recorded.reduce((s, e) => (e.date >= start && e.date < day ? s + e.cents : s), f.books.totalCents) };
}

/** What the community held as `day` (a first of the month) began, by the month's own source. */
function balanceOn(f: BalanceFacts, day: string, month: string, source: MonthSource, side: "ended" | "began"): Balance {
  if (source === "typed") {
    const t = f.typed.get(month);
    if (!t) return { unknown: "no_records" };
    return { cents: side === "ended" ? t.closingCents : t.closingCents - t.inCents + t.outCents };
  }
  if (source === "statements") return statementsBalance(f, day);
  if (source === "recorded") return recordedBalance(f, day);
  return { unknown: "no_records" };
}

/**
 * The gaps where each of `months` meets the month before it. Two recorded
 * months are the books' own business. A month with no records is compared only
 * after a month that has some: nothing is missing before the first records.
 */
export function monthGaps(months: readonly string[], sourceOf: (month: string) => MonthSource | null, firstMonth: string | null, f: BalanceFacts): MonthGap[] {
  const out: MonthGap[] = [];
  for (const to of months) {
    const from = shiftMonth(to, -1);
    const [a, b] = [sourceOf(from), sourceOf(to)];
    if (!a || !b || !firstMonth || from < firstMonth || (a === b && (a === "recorded" || a === "none"))) continue;
    const day = `${to}-01`;
    const ended = balanceOn(f, day, from, a, "ended");
    const began = balanceOn(f, day, to, b, "began");
    const unknown = "unknown" in ended ? { reason: ended.unknown, month: from } : "unknown" in began ? { reason: began.unknown, month: to } : null;
    if (unknown) {
      out.push({ from, to, kind: "unknown", endedWith: null, beganWith: null, difference: null, explained: false, reason: unknown.reason, reasonMonth: unknown.month });
      continue;
    }
    const [e, s] = [(ended as { cents: number }).cents, (began as { cents: number }).cents];
    if (e === s) continue;
    const atStart = b === "recorded" && f.books?.startDate === day;
    out.push({
      from, to, kind: "different", endedWith: e / 100, beganWith: s / 100, difference: Math.abs(s - e) / 100,
      explained: atStart && s - e === f.books!.inTransitCents - f.books!.unclearedCents,
      reason: null, reasonMonth: null,
    });
  }
  return out;
}

/** The gaps as an owner reads them: only real ones, and no amount while a fund is hidden from owners. */
export const gapsForOwner = (gaps: readonly MonthGap[], everyFundVisible: boolean): MonthGap[] =>
  gaps.filter((g) => g.kind === "different").map((g) => (everyFundVisible ? g : { ...g, endedWith: null, beganWith: null, difference: null, explained: false }));
