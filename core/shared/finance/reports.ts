/**
 * Reference reports — the pure half (docs/spec-finance-levels.md §2, §5).
 *
 * Fiscal years, default titles, grouping, the required-postings checklist and
 * the citation text Ask the HOA prints. Dates are "YYYY-MM-DD" strings read as
 * calendar days, never through a time zone.
 *
 * Pure: no Directus, no clock (callers pass `today`).
 */

export type ReportType =
  | "balance_sheet"
  | "income_statement"
  | "budget"
  | "budget_vs_actual"
  | "reserve_study"
  | "audit"
  | "tax_return"
  | "bank_statement"
  | "other";

export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  balance_sheet: "Balance sheet",
  income_statement: "Income statement",
  budget: "Budget",
  budget_vs_actual: "Budget vs. actual",
  reserve_study: "Reserve study",
  audit: "Audit or review",
  tax_return: "Tax return",
  bank_statement: "Bank statement",
  other: "Report",
};

/** The fields the pure helpers read; a Directus row satisfies it. */
export interface ReportRow {
  readonly id?: string;
  readonly title: string;
  readonly report_type: ReportType | string;
  readonly period_start: string | null;
  readonly period_end: string;
  readonly fiscal_year: number;
  readonly status?: "draft" | "published" | "withdrawn" | string;
  readonly audience?: "owners" | "board" | string;
}

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function parts(day: string): { y: number; m: number; d: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!m) throw new Error(`Not a calendar day: ${day}`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function clampMonth(startMonth: number): number {
  const n = Math.trunc(Number(startMonth));
  return n >= 1 && n <= 12 ? n : 1;
}

/** The year the fiscal year containing `date` ends in (start month 1 = the calendar year). */
export function fiscalYearOf(date: string, startMonth: number): number {
  const { y, m } = parts(date);
  const start = clampMonth(startMonth);
  return start === 1 || m < start ? y : y + 1;
}

/** First and last day of the fiscal year that ends in `year`. */
export function fiscalYearRange(year: number, startMonth: number): { start: string; end: string } {
  const s = clampMonth(startMonth);
  if (s === 1) return { start: `${year}-01-01`, end: `${year}-12-31` };
  const endMonth = s - 1;
  return { start: `${year - 1}-${pad(s)}-01`, end: `${year}-${pad(endMonth)}-${pad(daysIn(year, endMonth))}` };
}

function dayText(day: string): string {
  const { y, m, d } = parts(day);
  return `${SHORT[m - 1]} ${d}, ${y}`;
}

function isWholeMonths(start: string, end: string): boolean {
  const s = parts(start);
  const e = parts(end);
  return s.d === 1 && e.d === daysIn(e.y, e.m);
}

/** "Jun 2026", "Jan–Dec 2026", "Jul 2026–Jun 2027", "as of Dec 31, 2026", or the two days. */
export function reportPeriodLabel(periodStart: string | null, periodEnd: string): string {
  if (!periodStart) return `as of ${dayText(periodEnd)}`;
  if (!isWholeMonths(periodStart, periodEnd)) return `${dayText(periodStart)} to ${dayText(periodEnd)}`;
  const s = parts(periodStart);
  const e = parts(periodEnd);
  if (s.y === e.y && s.m === e.m) return `${SHORT[s.m - 1]} ${s.y}`;
  if (s.y === e.y) return `${SHORT[s.m - 1]}–${SHORT[e.m - 1]} ${s.y}`;
  return `${SHORT[s.m - 1]} ${s.y}–${SHORT[e.m - 1]} ${e.y}`;
}

/** "Income statement, June 2026"; a calendar year reads "Budget, 2026"; a point in time "Balance sheet, as of Dec 31, 2026". */
export function defaultReportTitle(type: ReportType, periodStart: string | null, periodEnd: string): string {
  const label = REPORT_TYPE_LABELS[type] ?? REPORT_TYPE_LABELS.other;
  if (!periodStart) return `${label}, as of ${dayText(periodEnd)}`;
  if (isWholeMonths(periodStart, periodEnd)) {
    const s = parts(periodStart);
    const e = parts(periodEnd);
    if (s.y === e.y && s.m === e.m) return `${label}, ${LONG[s.m - 1]} ${s.y}`;
    if (s.y === e.y && s.m === 1 && e.m === 12) return `${label}, ${s.y}`;
  }
  return `${label}, ${reportPeriodLabel(periodStart, periodEnd)}`;
}

/** Newest fiscal year first; within a year, `period_end` descending (stable for ties). */
export function groupReportsByYear<T extends ReportRow>(reports: readonly T[]): Array<{ fiscalYear: number; reports: T[] }> {
  const byYear = new Map<number, T[]>();
  for (const r of reports) {
    const list = byYear.get(r.fiscal_year);
    if (list) list.push(r);
    else byYear.set(r.fiscal_year, [r]);
  }
  return [...byYear.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([fiscalYear, list]) => ({
      fiscalYear,
      reports: [...list].sort((a, b) => (a.period_end < b.period_end ? 1 : a.period_end > b.period_end ? -1 : 0)),
    }));
}

export interface RequiredPosting {
  readonly key: "budget" | "year_end_statements" | "reserve_study" | "audit";
  readonly label: string;
  readonly done: boolean;
  /** Title(s) of the report(s) that satisfy it. */
  readonly report?: string;
}

/**
 * The generic checklist (Decided 5), for `fiscalYear` as the current year. Only
 * published reports count. Never enforced, no state rules:
 * next year's budget; last year's income statement and balance sheet; a reserve
 * study ending within the last three years of `today`; an audit or review for last year.
 */
export function requiredPostings(reports: readonly ReportRow[], fiscalYear: number, today: string): RequiredPosting[] {
  const live = reports.filter((r) => r.status === undefined || r.status === "published");
  const pick = (type: string, year: number) => live.find((r) => r.report_type === type && r.fiscal_year === year);

  const budget = pick("budget", fiscalYear + 1);
  const income = pick("income_statement", fiscalYear - 1);
  const balance = pick("balance_sheet", fiscalYear - 1);
  const audit = pick("audit", fiscalYear - 1);

  const t = parts(today);
  const cutoff = `${t.y - 3}-${pad(t.m)}-${pad(Math.min(t.d, daysIn(t.y - 3, t.m)))}`;
  const study = live
    .filter((r) => r.report_type === "reserve_study" && r.period_end >= cutoff && r.period_end <= today)
    .sort((a, b) => (a.period_end < b.period_end ? 1 : -1))[0];

  const out: RequiredPosting[] = [
    { key: "budget", label: `${fiscalYear + 1} budget`, done: !!budget, report: budget?.title },
    {
      key: "year_end_statements",
      label: `${fiscalYear - 1} income statement and balance sheet`,
      done: !!income && !!balance,
      report: income && balance ? `${income.title}; ${balance.title}` : undefined,
    },
    { key: "reserve_study", label: "Reserve study from the last three years", done: !!study, report: study?.title },
    { key: "audit", label: `${fiscalYear - 1} audit or review`, done: !!audit, report: audit?.title },
  ];
  return out.map((p) => (p.report === undefined ? { key: p.key, label: p.label, done: p.done } : p));
}

/** What `ai_doc_chunks.source_title` and `section` hold for a report. */
export function reportCitation(row: {
  readonly title: string;
  readonly report_type: ReportType | string;
  readonly period_start: string | null;
  readonly period_end: string;
}): { title: string; section: string } {
  const label = REPORT_TYPE_LABELS[row.report_type as ReportType] ?? REPORT_TYPE_LABELS.other;
  return { title: row.title, section: `${label}, ${reportPeriodLabel(row.period_start, row.period_end)}` };
}
