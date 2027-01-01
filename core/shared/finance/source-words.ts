/**
 * The words Finances says about where each month's figures come from, and where
 * the balances do not meet (docs/spec-finance-year-parts.md §3.1–§3.3). The page
 * and the CSV both read them from here. Pure.
 */
import type { FinancesAnswer, FinancesMonth } from "../reporting/finances";
import { monthRuns } from "../reporting/finances";
import { formatMoney } from "../ledger/entries";
import type { MonthGap } from "./month-sources";

const full = (ym: string): string => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
export const fullYear = (ym: string): string => `${full(ym)} ${ym.slice(0, 4)}`;

/** The months of the period, in order. */
const periodMonths = (a: FinancesAnswer): FinancesMonth[] => a.months.filter((m) => m.month >= a.period.start.slice(0, 7) && m.month <= a.period.end.slice(0, 7));

/** "January to March 2027", "November 2026 to February 2027", "April 2027". */
export const span = (first: string, last: string): string =>
  first === last ? fullYear(first) : first.slice(0, 4) === last.slice(0, 4) ? `${full(first)} to ${fullYear(last)}` : `${fullYear(first)} to ${fullYear(last)}`;

function wordsFor(m: FinancesMonth, many: boolean): string {
  if (m.source === "recorded") return "recorded in HOA Connect";
  if (m.source === "none") return "no records";
  if (m.source === "statements") return `from bank statements${m.ownersSee ? "" : ", not shared with owners"}`;
  return `entered by the board${m.overRecorded ? `. Money recorded for ${many ? "these months" : "this month"} is not counted.` : ""}`;
}

export interface SourceLine {
  /** "January to March 2027". */
  months: string;
  words: string;
  /** The "YYYY-MM" months the line covers. */
  keys: string[];
}

/** One line per run of months with one source. A period wholly recorded here has none: there is nothing to say. */
export function sourceLines(a: FinancesAnswer): SourceLine[] {
  const months = periodMonths(a).filter((m) => m.source);
  if (months.every((m) => m.source === "recorded")) return [];
  const runs: FinancesMonth[][] = [];
  for (const m of months) {
    const last = runs.at(-1)?.[0];
    if (last && last.source === m.source && last.overRecorded === m.overRecorded && last.ownersSee === m.ownersSee) runs.at(-1)!.push(m);
    else runs.push([m]);
  }
  return runs.map((r) => ({ months: span(r[0]!.month, r.at(-1)!.month), words: wordsFor(r[0]!, r.length > 1), keys: r.map((m) => m.month) }));
}

/** The line under the list, when a month of the period has totals and no detail. */
export const totalsLine = (a: FinancesAnswer): string | null =>
  periodMonths(a).some((m) => m.source === "typed" || m.source === "statements") ? "Months from bank statements or entered by the board show totals only." : null;

/** "March 31": the day before a month begins. */
const dayBefore = (ym: string): string => new Date(Date.parse(`${ym}-01T00:00:00Z`) - 86_400_000).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

export function gapText(g: MonthGap): string {
  const two = g.from.slice(0, 4) === g.to.slice(0, 4) ? `${full(g.from)} and ${fullYear(g.to)}` : `${fullYear(g.from)} and ${fullYear(g.to)}`;
  if (g.kind === "different") {
    const head = `The balances do not match between ${two}.`;
    if (g.difference == null) return `${head} The board can tell you more.`;
    const said = `${head} ${full(g.from)} ended with ${formatMoney(g.endedWith)} and ${full(g.to)} began with ${formatMoney(g.beganWith)}, a difference of ${formatMoney(g.difference)}.`;
    return g.explained ? `${said} Checks and deposits that had not reached the bank by ${dayBefore(g.to)} account for it. They are in neither month's figures.` : said;
  }
  const month = g.reasonMonth ?? g.from;
  const why =
    g.reason === "books_not_open" ? "the books are not open yet"
    : g.reason === "quickbooks" ? "QuickBooks holds the books"
    : g.reason === "no_records" ? `there are no records for ${full(month)}`
    : `no statement gives ${full(month)}'s ${month === g.from ? "closing" : "opening"} balance`;
  return `${two} can't be compared: ${why}.`;
}

/** "Compares January to June, the months both years have.": said only when the comparison is narrower than the period. */
export const comparedLine = (a: FinancesAnswer): string | null =>
  a.comparedMonths.length && a.comparedMonths.length < periodMonths(a).length ? `Compares ${monthRuns(a.comparedMonths)}, the months both years have.` : null;

export const stripedLine = (a: FinancesAnswer): string | null =>
  a.comparedFromTotals.thisYear || a.comparedFromTotals.lastYear ? "Striped bars include months from bank statements or entered by the board." : null;

/**
 * What the period line says before its dates. A year that stops before the
 * latest month that has begun says where it stops.
 */
export function periodWords(a: FinancesAnswer): string {
  if (a.period.month) return `${full(a.period.month)} only`;
  if (a.period.kind === "year") return "The whole year";
  const last = a.period.end.slice(0, 7);
  const next = a.months[a.months.findIndex((m) => m.month === last) + 1];
  return next?.source === "none" ? `Through ${full(last)}` : "Year to date";
}
