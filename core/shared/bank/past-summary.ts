/**
 * The Past Years year summary and per-home grid (docs/spec-past-books.md §7.1
 * to §7.3). Pure, in cents. Fund figures (§7.4) are in `past-year-figures.ts`.
 *
 *   - Every figure carries the rows that make it, with each row's part, so a
 *     total always opens its rows.
 *   - Only confirmed lines count. A suggestion, an `unexplained` line and the
 *     part of a row no confirmed line covers are "Not yet labelled" (§4.3).
 *   - Balances come from the statements: a day's balance is a statement's
 *     opening plus the stored rows since its first day. The year's closing is
 *     therefore the last statement's closing when no row follows it.
 */
import { fiscalYearOf, fiscalYearRange } from "../finance/reports";
import { EXPENSE_CATEGORIES, PAST_INCOME } from "../finance/categories";
import { LOAN_KINDS } from "./row-lines";

// ── Inputs ──────────────────────────────────────────────────────────────────

export interface PastLine {
  cents: number;
  kind: string;
  unitId: string | null;
  fundId: string | null;
  category: string | null;
  forMonths: ReadonlyArray<{ month: string; cents: number }> | null;
  confirmed: boolean;
  /** Who was paid, when the reader asked for it. */
  vendor?: { id: string; company?: string | null; name?: string | null; hoa_member?: string | { id?: unknown } | null } | null;
}

export interface PastBankRow {
  id: string;
  date: string;
  cents: number;
  name: string;
  accountId: string | null;
  lines: readonly PastLine[];
}

export interface PastStatement {
  accountId: string;
  start: string;
  end: string;
  openingCents: number;
  closingCents: number;
}

export interface SummaryInput {
  year: number;
  /** The month the fiscal year starts (1 to 12). */
  startMonth: number;
  /** The books' start; only rows before it, or uploaded, are given. */
  startDate: string | null;
  /** Every past row of the community: the grid and the balances read across years. */
  rows: readonly PastBankRow[];
  statements: readonly PastStatement[];
  accounts: ReadonlyArray<{ id: string; label: string }>;
  units: ReadonlyArray<{ id: string; label: string }>;
  funds: ReadonlyArray<{ id: string; name: string }>;
  /** 4.11's statement lines, to check December's closing against. */
  openingStatement?: ReadonlyArray<{ bankAccountId: string | null; endingCents: number }>;
  /** What each home owed, by month, from the past rates (`owedTable` over the year's months). */
  owed?: ReadonlyMap<string, ReadonlyArray<{ month: string; lines: ReadonlyArray<{ cents: number }> }>>;
  /** Owed on the first day of the year, per home (typed, or carried from the year before). */
  openingOwed?: Readonly<Record<string, number>>;
}

// ── Answers ─────────────────────────────────────────────────────────────────

/** A total and the rows behind it, each with its part (signed, in cents). */
export interface Figure {
  cents: number;
  rows: Array<{ id: string; cents: number }>;
}

export type Proof = "adds_up" | "not_proved" | "does_not_add_up";

export interface MonthSummary {
  month: string;
  openingCents: number | null;
  in: Figure;
  out: Figure;
  closingCents: number | null;
  proof: Proof;
}

export interface AccountSummary {
  accountId: string;
  label: string;
  openingCents: number | null;
  in: Figure;
  out: Figure;
  closingCents: number | null;
  months: MonthSummary[];
  openingCheck: { matches: boolean; openingSaysCents: number; statementsCents: number } | null;
}

export interface CategoryLine extends Figure {
  key: string;
  label: string;
  fundId: string | null;
  fund: string | null;
}

export interface GridHome {
  unitId: string;
  label: string;
  months: Figure[];
  /** Owner payments dated in the year that name no month. */
  noMonth: Figure;
  total: Figure;
  paidAhead: Figure;
  /** What was owed each month, from the past rates; null with no rates. */
  owed: number[] | null;
  owedCents: number | null;
  /** Owed on the first day. */
  openingOwedCents: number;
  /** Owed on the first day + owed for the year − paid; positive is behind. Null with no rates. */
  differenceCents: number | null;
  /** Months paid less than owed. */
  behind: string[];
}

export interface YearSummary {
  year: number;
  /** YYYY-MM, the fiscal year's months before the start. */
  months: string[];
  accounts: AccountSummary[];
  openingCents: number | null;
  closingCents: number | null;
  in: CategoryLine[];
  out: CategoryLine[];
  totalIn: Figure;
  totalOut: Figure;
  /** Loan money received and principal repaid, in neither total; absent with none. */
  loans?: CategoryLine[];
  /** Money in and out no confirmed line covers, by account. */
  notLabelled: Array<{ accountId: string | null; label: string } & Figure>;
  grid: GridHome[];
}

// ── Days ────────────────────────────────────────────────────────────────────

export const nextDay = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const nextMonth = (ym: string): string => {
  const [y, m] = [Number(ym.slice(0, 4)), Number(ym.slice(5, 7))];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/** The fiscal year's months, up to the books' start. */
export function monthsOfYear(year: number, startMonth: number, startDate: string | null): string[] {
  const { start } = fiscalYearRange(year, startMonth);
  const out: string[] = [];
  let ym = start.slice(0, 7);
  for (let i = 0; i < 12; i++, ym = nextMonth(ym)) if (!startDate || `${ym}-01` < startDate) out.push(ym);
  return out;
}

/** "Mar 2025". */
export const monthName = (ym: string): string => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

// ── Figures ─────────────────────────────────────────────────────────────────

export const figure = (): Figure => ({ cents: 0, rows: [] });

export function addTo(f: Figure, id: string, cents: number): void {
  if (!cents) return;
  f.cents += cents;
  const had = f.rows.find((r) => r.id === id);
  if (had) had.cents += cents;
  else f.rows.push({ id, cents });
}

/** The row's money no confirmed line covers (an `unexplained` line does not). */
export function unlabelledCents(row: Pick<PastBankRow, "cents" | "lines">): number {
  return row.cents - row.lines.filter((l) => l.confirmed && l.kind !== "unexplained").reduce((s, l) => s + l.cents, 0);
}

// ── Balances ────────────────────────────────────────────────────────────────

/** The day after a YYYY-MM-DD day. */
export const dayAfter = (day: string): string => new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * Some banks print the last statement's date as this one's first day. That
 * day's rows are the earlier statement's, so a statement whose first day is
 * another's last day starts the day after. Per account.
 */
export function withOwnStart<T extends { accountId?: string; start: string; end: string }>(statements: readonly T[]): T[] {
  return statements.map((s) =>
    s.start < s.end && statements.some((p) => p !== s && (p.accountId ?? "") === (s.accountId ?? "") && p.end === s.start && p.start < s.start)
      ? { ...s, start: dayAfter(s.start) }
      : s,
  );
}

/**
 * The balance at the start of `day`: the latest statement starting on or
 * before it (else the earliest), and the stored rows between its first day and
 * `day`. Null with no statement.
 */
export function balanceAt(statements: readonly PastStatement[], rows: ReadonlyArray<{ date: string; cents: number }>, day: string): number | null {
  const sorted = withOwnStart(statements).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const from = sorted.filter((s) => s.start <= day).at(-1) ?? sorted[0];
  if (!from) return null;
  const sum = (lo: string, hi: string) => rows.reduce((s, r) => s + (r.date >= lo && r.date < hi ? r.cents : 0), 0);
  return from.start <= day ? from.openingCents + sum(from.start, day) : from.openingCents - sum(day, from.start);
}

/**
 * A month's proof (§2.5): no statement over it is "not proved". A statement
 * that no longer adds up over the stored rows, or whose opening does not follow
 * the statement before it (no whole month between them), is "does not add up".
 */
export function monthProof(month: string, statements: readonly PastStatement[], rows: ReadonlyArray<{ date: string; cents: number }>): Proof {
  const sorted = withOwnStart(statements).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const over = sorted.filter((s) => s.start.slice(0, 7) <= month && s.end.slice(0, 7) >= month);
  if (!over.length) return "not_proved";
  const sum = (lo: string, hi: string) => rows.reduce((s, r) => s + (r.date >= lo && r.date <= hi ? r.cents : 0), 0);
  for (const s of over) {
    if (s.openingCents + sum(s.start, s.end) !== s.closingCents) return "does_not_add_up";
    if (s.start.slice(0, 7) !== month) continue;
    const before = sorted.filter((p) => p.end < s.start).sort((a, b) => a.end.localeCompare(b.end)).at(-1);
    if (!before || nextMonth(before.end.slice(0, 7)) < s.start.slice(0, 7)) continue;
    const between = rows.reduce((t, r) => t + (r.date > before.end && r.date < s.start ? r.cents : 0), 0);
    if (before.closingCents + between !== s.openingCents) return "does_not_add_up";
  }
  return "adds_up";
}

// ── The summary ─────────────────────────────────────────────────────────────

const FIXED_LABELS: Record<string, string> = {
  owner: "Owner payments, not split",
  paid_ahead: "Paid ahead",
  transfer: "Transfers",
  owner_refund: "Refunds to owners",
  not_ours: "Not ours",
  loan_draw: "Loan money received",
  loan_principal: "Loan principal repaid",
};

/** Which line of the summary a confirmed line adds to. */
function categoryOf(l: PastLine): { key: string; label: string } {
  if (l.kind === "owner_payment") {
    const c = PAST_INCOME.find((p) => p.key === l.category);
    return c ? { key: c.key, label: c.label } : { key: "owner", label: FIXED_LABELS.owner! };
  }
  if (FIXED_LABELS[l.kind]) return { key: l.kind, label: FIXED_LABELS[l.kind]! };
  const key = l.category ?? (l.kind === "bank_fee" ? "bank_fees" : l.kind);
  const hit = [...PAST_INCOME, ...EXPENSE_CATEGORIES].find((c) => c.key === key);
  // A refund or a returned payment: money in under an expense's category, on a line of its own.
  if (l.kind === "expense" && l.cents > 0) return { key: `refund:${key}`, label: `Refunds: ${hit?.label ?? "Other"}` };
  return { key, label: hit?.label ?? "Other" };
}

export function yearSummary(input: SummaryInput): YearSummary {
  const { year, startMonth, startDate } = input;
  const range = fiscalYearRange(year, startMonth);
  const months = monthsOfYear(year, startMonth, startDate);
  const end = startDate && startDate <= range.end ? startDate : nextDay(range.end);
  const inYear = input.rows.filter((r) => fiscalYearOf(r.date, startMonth) === year);
  const fundName = new Map(input.funds.map((f) => [f.id, f.name]));
  const accountName = new Map(input.accounts.map((a) => [a.id, a.label]));

  // Per account and month (§7.1).
  const accounts: AccountSummary[] = [];
  for (const account of input.accounts) {
    const all = input.rows.filter((r) => r.accountId === account.id);
    const mine = inYear.filter((r) => r.accountId === account.id);
    const statements = input.statements.filter((s) => s.accountId === account.id);
    const overlaps = statements.some((s) => s.end >= range.start && s.start < end);
    if (!mine.length && !overlaps) continue;
    const sides = (list: readonly PastBankRow[]) => {
      const inn = figure();
      const out = figure();
      for (const r of list) addTo(r.cents >= 0 ? inn : out, r.id, r.cents);
      return { in: inn, out };
    };
    const openingCents = balanceAt(statements, all, range.start);
    const closingCents = balanceAt(statements, all, end);
    const line = input.openingStatement?.find((l) => l.bankAccountId === account.id);
    // Only the year that ends where the books start is checked against it.
    const lastPast = !!startDate && nextDay(range.end) >= startDate && range.start < startDate;
    accounts.push({
      accountId: account.id,
      label: account.label,
      openingCents,
      ...sides(mine),
      closingCents,
      months: months.map((month) => ({
        month,
        openingCents: balanceAt(statements, all, `${month}-01`),
        ...sides(mine.filter((r) => r.date.startsWith(month))),
        closingCents: balanceAt(statements, all, `${nextMonth(month)}-01`),
        proof: monthProof(month, statements, all),
      })),
      openingCheck: lastPast && line && closingCents != null ? { matches: line.endingCents === closingCents, openingSaysCents: line.endingCents, statementsCents: closingCents } : null,
    });
  }
  const sumOf = (pick: (a: AccountSummary) => number | null): number | null =>
    accounts.length && accounts.every((a) => pick(a) != null) ? accounts.reduce((s, a) => s + pick(a)!, 0) : null;

  // Per fund and category (§7.2).
  const inMap = new Map<string, CategoryLine>();
  const outMap = new Map<string, CategoryLine>();
  const totalIn = figure();
  const totalOut = figure();
  const notLabelled = new Map<string, YearSummary["notLabelled"][number]>();
  const loanMap = new Map<string, CategoryLine>();
  for (const r of inYear) {
    const borrowed = r.lines.reduce((s, l) => s + (l.confirmed && LOAN_KINDS.has(l.kind) ? l.cents : 0), 0);
    addTo(r.cents >= 0 ? totalIn : totalOut, r.id, r.cents - borrowed);
    for (const l of r.lines) {
      if (!l.confirmed || l.kind === "unexplained") continue;
      const map = LOAN_KINDS.has(l.kind) ? loanMap : l.cents >= 0 ? inMap : outMap;
      const { key, label } = categoryOf(l);
      const id = `${l.fundId ?? ""}:${key}`;
      if (!map.has(id)) map.set(id, { key, label, fundId: l.fundId, fund: l.fundId ? (fundName.get(l.fundId) ?? "Fund") : null, ...figure() });
      addTo(map.get(id)!, r.id, l.cents);
    }
    const open = unlabelledCents(r);
    if (open) {
      const k = r.accountId ?? "";
      if (!notLabelled.has(k)) notLabelled.set(k, { accountId: r.accountId, label: accountName.get(k) ?? "Account", ...figure() });
      addTo(notLabelled.get(k)!, r.id, open);
    }
  }
  const byFund = (a: CategoryLine, b: CategoryLine) => (a.fund ?? "~").localeCompare(b.fund ?? "~") || a.label.localeCompare(b.label);

  return {
    year,
    months,
    accounts,
    openingCents: sumOf((a) => a.openingCents),
    closingCents: sumOf((a) => a.closingCents),
    in: [...inMap.values()].sort(byFund),
    out: [...outMap.values()].sort(byFund),
    totalIn,
    totalOut,
    ...(loanMap.size ? { loans: [...loanMap.values()].sort(byFund) } : {}),
    notLabelled: [...notLabelled.values()],
    grid: homeGrid(input, months),
  };
}

// ── The grid (§7.3) ─────────────────────────────────────────────────────────

/**
 * One row per home: owner payments by the month they were for (from any row,
 * whenever it arrived), those naming no month under the row's own year, and
 * money paid ahead from this year's rows.
 */
export function homeGrid(input: Pick<SummaryInput, "rows" | "units" | "year" | "startMonth" | "owed" | "openingOwed">, months: readonly string[]): GridHome[] {
  const homes = new Map<string, GridHome>(
    input.units.map((u) => [
      u.id,
      {
        unitId: u.id, label: u.label, months: months.map(figure), noMonth: figure(), total: figure(), paidAhead: figure(),
        owed: null, owedCents: null, openingOwedCents: input.openingOwed?.[u.id] ?? 0, differenceCents: null, behind: [],
      },
    ]),
  );
  const at = new Map(months.map((m, i) => [m, i]));
  for (const r of input.rows) {
    const mine = fiscalYearOf(r.date, input.startMonth) === input.year;
    for (const l of r.lines) {
      const home = l.confirmed && l.unitId ? homes.get(l.unitId) : undefined;
      if (!home) continue;
      if (l.kind === "paid_ahead") {
        if (mine) addTo(home.paidAhead, r.id, l.cents);
      } else if (l.kind === "owner_payment") {
        if (l.forMonths?.length) {
          for (const m of l.forMonths) {
            const i = at.get(m.month);
            if (i === undefined) continue;
            addTo(home.months[i]!, r.id, m.cents);
            addTo(home.total, r.id, m.cents);
          }
        } else if (mine) {
          addTo(home.noMonth, r.id, l.cents);
          addTo(home.total, r.id, l.cents);
        }
      }
    }
  }
  if (input.owed) {
    for (const home of homes.values()) {
      const byMonth = new Map((input.owed.get(home.unitId) ?? []).map((m) => [m.month, m.lines.reduce((s, l) => s + l.cents, 0)]));
      home.owed = months.map((m) => byMonth.get(m) ?? 0);
      home.owedCents = home.owed.reduce((s, c) => s + c, 0);
      home.differenceCents = home.openingOwedCents + home.owedCents - home.total.cents;
      home.behind = months.filter((m, i) => home.owed![i]! > home.months[i]!.cents);
    }
  }
  return [...homes.values()];
}

/**
 * Owed on the first day of `year`, per home (§7.3): typed on the year when it
 * is; else, with rates, the earlier worksheet year's closing difference; else
 * nothing.
 */
export function openingOwedOf(
  input: Pick<SummaryInput, "rows" | "units" | "startMonth" | "startDate" | "owed">,
  year: number,
  years: ReadonlyArray<{ year: number; openingOwed: Record<string, number> | null }>,
  depth = 0,
): Record<string, number> {
  const typed = years.find((y) => y.year === year)?.openingOwed;
  if (typed) return { ...typed };
  if (!input.owed || depth > 50 || !years.some((y) => y.year === year - 1)) return {};
  const before = year - 1;
  const grid = homeGrid({ ...input, year: before, openingOwed: openingOwedOf(input, before, years, depth + 1) }, monthsOfYear(before, input.startMonth, input.startDate));
  return Object.fromEntries(grid.filter((h) => h.differenceCents).map((h) => [h.unitId, h.differenceCents!]));
}
