/**
 * Finances — the reader (docs/plan-finance-dashboard.md §2–§4, §5a;
 * docs/spec-finance-dashboard.md §2). From a community's rows to the page's
 * answer: money in, money out, net, budget to date, twelve months, by
 * category, by vendor, income by type, this year and last.
 *
 * Every figure is `ledger.ts`: income is `incomeEntriesFromAllocations`
 * (`payment`, `credit`, `refund`; `credit_applied` and credit memos skipped),
 * money out is paid expenses dated `paid_date ?? expense_date` (books rule 4),
 * then `entriesForFund` and `entriesSinceFundOpenings`. Transfers are neither:
 * the reader never calls `transferEntriesForFund`.
 *
 * Each month has one source (docs/spec-finance-year-parts.md §2): typed by the
 * board, recorded here, or Past Years bank statements. Entries of the other
 * sources dated in that month are dropped before any figure is built.
 *
 * Two viewers. The board (a seat, an admin, the bookkeeper grant) sees every
 * fund, fees apart, vendors, a draft budget tagged, and expense ids. An owner
 * sees owner-visible funds, Fees as one figure, vendors only when the
 * community allows (then with the vendor's id, for its page), an adopted budget
 * only, and no member, unit or transaction id anywhere.
 *
 * Pure: no Directus, no clock (the route passes the community's `today`).
 */
import {
  byCategory,
  entriesForFund,
  entriesSinceFundOpenings,
  expenseEntriesFromExpenses,
  incomeEntriesFromAllocations,
  monthKey,
  summarize,
  type AllocationLike,
  type LedgerEntry,
} from "./ledger";
import { operatingFundOf } from "../funds/balances";
import { fiscalYearOf, fiscalYearRange } from "../finance/reports";
import { expenseCategoryLabel, INCOME_GROUPS, incomeGroupOf } from "../finance/categories";
import { vendorLabel } from "../finance/vendors";
import { namesOne, namesPattern, peoplePattern } from "../finance/hidden-names";
import { isMonth, monthEnd, monthEntries, monthName, monthYear, type MonthLine } from "../finance/month-totals";
import { gapsForOwner, monthGaps, monthSourceOf, shiftMonth, type BooksOpening, type MonthGap, type MonthSource } from "../finance/month-sources";
import { monthsFromTo, prepaidNote, spreadCents, type CoveredPayment } from "../finance/covered-months";
import type { PastStatement } from "../bank/past-summary";
import { budgetByCategory, budgetTotal, fiscalMonthIndex, normalizeBudgetLines, type BudgetLineLike, type BudgetPeriod } from "../finance/budget";

// ── Rows ───────────────────────────────────────────────────────────────────

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export type FinancesViewer = "board" | "owner";

export interface FinFund {
  id: string;
  name?: string | null;
  kind?: string | null;
  status?: string | null;
  owner_visible?: boolean | null;
  opening_balance_date?: string | null;
  date_created?: string | null;
}

export interface FinVendor {
  id: string;
  /** The vendor's name is `company`; `name` is an optional contact person (`vendorLabel`). */
  company?: string | null;
  name?: string | null;
  /** Set when the vendor is a member of the community (a refund, a reimbursement). */
  hoa_member?: Ref;
}

export interface FinExpense {
  id: string;
  status?: string | null;
  title?: string | null;
  amount?: unknown;
  category?: string | null;
  fund?: Ref;
  paid_date?: string | null;
  expense_date?: string | null;
  /** What was typed. */
  vendor?: string | null;
  /** The directory vendor, read with `name` and `hoa_member`. */
  vendor_ref?: FinVendor | string | null;
  /** The first and last day it covers, when it covers more than a month. */
  covers_from?: string | null;
  covers_to?: string | null;
  /** The project it is for, when the reader asked for it. */
  project?: Ref;
}

export interface FinBudget {
  id?: string;
  fund?: Ref;
  state?: string | null;
  lines: BudgetLineLike[];
}

/** One `bank_transactions` row: dollars, money in positive (the feed's sign). */
export interface FinBankRow {
  amount?: unknown;
  date?: string | null;
  pending?: boolean | null;
  removed_at?: string | null;
  match_kind?: string | null;
}

export interface FinancesInput {
  viewer: FinancesViewer;
  allocations: AllocationLike[];
  /** The community's Stripe mode; with the rows' `transaction` it leaves out pending, failed and other-mode money. */
  mode?: "test" | "live" | null;
  /** Charge id → `request_type`. */
  requestTypes: ReadonlyMap<string, string | null | undefined>;
  expenses: FinExpense[];
  funds: FinFund[];
  /** `fiscal_year_start_month`; anything but 1–12 reads as 1. */
  startMonth: unknown;
  /** The community's calendar day, YYYY-MM-DD. */
  today: string;
  /** The fiscal year (the year it ends in); default: the year holding `today`. */
  year?: number | null;
  /** One fund's id; empty for all (the viewer's) funds. */
  fund?: string | null;
  /** "YYYY-MM" inside the year: that month instead of the year to date. */
  month?: string | null;
  /** An expense category: its lines for the period come back in `lines`. */
  category?: string | null;
  /** A By-vendor row's `key` for the same period: its lines come back in `lines`. Needs the vendor view. */
  vendor?: string | null;
  /** The budgets for `year`, every fund. The reader picks the viewer's. */
  budgets?: FinBudget[] | null;
  ownersSeeVendors?: boolean;
  /** Lower-cased full names of the community's members: an expense whose typed vendor is one names an owner. */
  memberNames?: ReadonlySet<string>;
  /** Every name the directory knows a vendor by: a title that holds one is not shown to owners while vendors are hidden. */
  vendorNames?: readonly string[];
  /** Bank rows for the "no category yet" line; null when the bank feed is off. */
  bankRows?: FinBankRow[] | null;
  quickbooksLeads?: boolean;
  /** The books' start (`booksStartFrom`, a draft's too): earlier months are Past Years'. */
  booksStart?: string | null;
  /** Past Years statement years the viewer may see: `pastYearFigures` entries dated by bank day, and the months with records (default: every month with an entry). An owner is given shared months only. */
  pastYears?: ReadonlyArray<{ year: number; entries: readonly LedgerEntry[]; months?: readonly string[]; shared?: boolean }>;
  /** What the month-end balances are worked out from (§2.4); no answer carries any of it but the gaps' totals. */
  balances?: { statements: readonly PastStatement[]; rows: ReadonlyArray<{ accountId: string | null; date: string; cents: number }>; books: BooksOpening | null };
  /** Months the board typed that are in use (docs/spec-finance-dashboard.md §6): each supplies its own month, over recorded money and statements alike. `statement` is the file's id, only when the viewer may open it. */
  typedMonths?: ReadonlyArray<{ month: string; lines: readonly MonthLine[]; closingBalance: number; statement: string | null }>;
  /** The community does not record expenses (the Records level): figures only, no vendors and no expense lines. */
  totalsOnly?: boolean;
  /** Online payment fees the community covered (`coveredFeeEntries`, docs/spec-payout-clarity.md §6): derived money out under `bank_fees`, never stored. */
  coveredFees?: ReadonlyArray<LedgerEntry & { coveredFee: { paymentId: string } }>;
}

// ── Answer ─────────────────────────────────────────────────────────────────

export interface FinancesPeriod {
  kind: "year_to_date" | "year" | "month";
  /** First and last day counted (inclusive). */
  start: string;
  end: string;
  month: string | null;
}

export interface FinancesBudgetFigure {
  draft: boolean;
  /** Budgeted money out for the period. */
  expense: number;
  /** Budgeted money in for the period. */
  income: number;
  /** Budget out − money out: positive is under, negative over. */
  difference: number;
  status: "under" | "over" | "on";
}

export interface FinancesCategoryRow {
  category: string;
  label: string;
  total: number;
  /** The budget for the period; null without a budget. */
  budget: number | null;
}

export interface FinancesVendorRow {
  /** Opaque row key ("v0", "v1"…: the rank in this period). A tap asks for it; the server resolves it. */
  key: string;
  /** The directory vendor's id, for its page (/finances/vendors/<id>, whose route checks again); null for the groups. An owner has rows only while the community shows vendors, and an owner who was paid is in a group. */
  vendorId: string | null;
  /** `fees`: covered online payment fees, which have no expense or vendor (board only; an owner has them in `no_vendor`). `totals_only`: the months with no vendors (typed, or from statements), so the rows add up to money out. */
  kind: "vendor" | "everyone_else" | "no_vendor" | "owner_refunds" | "fees" | "totals_only";
  name: string;
  total: number;
}

export interface FinancesIncomeRow {
  key: string;
  label: string;
  /** The budget group the row belongs to (`INCOME_GROUPS` key). */
  group: string;
  total: number;
}

export interface FinancesLine {
  date: string;
  title: string;
  amount: number;
  /** Board always; owners only when the community shows vendors. */
  vendor?: string | null;
  /** Board only. */
  expenseId?: string;
  /** A month's online payment fees (§6.4 of docs/spec-payout-clarity.md): how many payments it sums. Board only; no expense behind it. */
  payments?: number;
  /** "YYYY-MM": this is a whole month's total, not one expense (typed, or from statements). */
  totalOf?: string;
}

export interface FinancesMonth {
  month: string;
  label: string;
  income: number;
  expense: number;
  /** Null: the month has not begun. */
  source: MonthSource | null;
  /** Typed figures stand in for money recorded in this month. */
  overRecorded: boolean;
  /** False for a statement month not shared with owners (the board's view). */
  ownersSee: boolean;
}

export interface FinancesAnswer {
  viewer: FinancesViewer;
  year: number;
  /** "2027", or "FY 2027 · Jul–Jun". */
  yearLabel: string;
  /** The current year and every year with entries, newest first. */
  years: number[];
  /** Each year's sources, in the order its months use them; empty with none. */
  yearSources: Record<number, MonthSource[]>;
  /** Where the balances do not meet between two months, or can't be compared (board). All funds only. */
  gaps: MonthGap[];
  /** The months of the period that this year and last are compared over: those with records in both. */
  comparedMonths: string[];
  /** Whether a compared month, this year's or last year's, is from statements or typed. */
  comparedFromTotals: { thisYear: boolean; lastYear: boolean };
  /** The typed months inside the period, in order; null with none. */
  typedMonths: Array<{ month: string; label: string; closingBalance: number; statement: string | null }> | null;
  /** No vendors and no expense lines to open: a tapped category gives its total only. */
  totalsOnly: boolean;
  startMonth: number;
  fund: string | null;
  funds: Array<{ id: string; name: string; kind: string }>;
  period: FinancesPeriod;
  /** Viewed funds whose opening date falls after the period starts: their earlier money is in the opening balance, not in these figures. */
  openings: Array<{ name: string; date: string }>;
  moneyIn: number;
  moneyOut: number;
  net: number;
  /** Absent (null) without a budget the viewer may see. */
  budget: FinancesBudgetFigure | null;
  /** Twelve, fiscal order, the whole year (months after today are zero). */
  months: FinancesMonth[];
  byCategory: FinancesCategoryRow[];
  /** Null for an owner when the community hides vendors. */
  byVendor: FinancesVendorRow[] | null;
  incomeByType: FinancesIncomeRow[];
  /** Budgeted money in for the period by `INCOME_GROUPS` key; null without a budget. */
  incomeBudget: Record<string, number> | null;
  /** This year by category beside last year, over `comparedMonths`. */
  thisYearAndLast: Array<{ category: string; label: string; thisYear: number; lastYear: number }>;
  /** Board only, with the bank feed: open money-out bank rows in the period. Null otherwise. */
  atBankNoCategory: { count: number; total: number } | null;
  quickbooksLeads: boolean;
  /** Payments that cover many months, as this year sees them: information beside the category, in no figure. */
  prepaid: Array<{ category: string; note: string }>;
  /** Board only: every such payment, whatever the year, for a budget's first figures. */
  covered: CoveredPayment[] | null;
  /** When `category` was asked: its expense lines for the period, newest first. */
  lines: FinancesLine[] | null;
}

// ── Helpers ────────────────────────────────────────────────────────────────

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100);
const dollars = (c: number) => c / 100;
const round2 = (n: number) => dollars(cents(n));
const toNum = (v: unknown): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : 0;
};
/** A past income group's key → a charge type that falls in the same group, so both sources read through `incomeGroupOf`. */
const PAST_GROUP_TYPE: Record<string, string> = { dues: "monthly_dues", assessments: "assessment", fees: "late_fee", past_balances: "balance_forward", paid_ahead: "credit", other: "other" };
/** Expense categories, plus the two a past year adds. */
const categoryLabel = (key: string): string => (key === "not_labelled" ? "Not yet labelled" : key === "owner_refund" ? "Refunds to owners" : expenseCategoryLabel(key));
const dayOf = (d: string | null | undefined) => String(d ?? "").slice(0, 10);

export const startMonthFrom = (v: unknown): number => {
  const n = Math.trunc(Number(v));
  return n >= 1 && n <= 12 ? n : 1;
};

export function fiscalYearLabel(year: number, startMonth: number): string {
  const s = startMonthFrom(startMonth);
  if (s === 1) return String(year);
  return `FY ${year} · ${SHORT[s - 1]}–${SHORT[(s + 10) % 12]}`;
}

/** The twelve "YYYY-MM" keys of fiscal year `year`, in order. */
export function fiscalMonths(year: number, startMonth: number): string[] {
  const { start } = fiscalYearRange(year, startMonthFrom(startMonth));
  let y = Number(start.slice(0, 4));
  let m = Number(start.slice(5, 7));
  const out: string[] = [];
  for (let i = 0; i < 12; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

const lastDayOf = (month: string) => {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

const within = (e: LedgerEntry, start: string, end: string) => {
  const d = dayOf(e.date);
  return d >= start && d <= end;
};

/** Board labels for income: fee types apart. Owners see `INCOME_GROUPS`. */
const BOARD_TYPE_LABELS: Record<string, string> = {
  late_fee: "Late fees",
  interest: "Interest",
  collection_cost: "Collection costs",
  fine: "Fines",
};

/**
 * Open money-out bank rows (not pending, not removed, matched to nothing) in
 * [start, end]: the "payments at the bank with no category yet" line.
 */
export function bankRowsWithoutCategory(rows: readonly FinBankRow[], start: string, end: string): { count: number; total: number } {
  let count = 0;
  let c = 0;
  for (const r of rows) {
    const amount = cents(toNum(r.amount));
    if (amount >= 0 || r.pending || r.removed_at || (r.match_kind ?? "none") !== "none") continue;
    const d = dayOf(r.date);
    if (!d || d < start || d > end) continue;
    count++;
    c += -amount;
  }
  return { count, total: dollars(c) };
}

/** Where a year's figures come from, when it is not recorded money. */
export const yearSourceTag = (a: Pick<FinancesAnswer, "yearSources">, year: number): string | null => {
  const sources = a.yearSources[year] ?? [];
  if (sources.length > 1) return "More than one source";
  return sources[0] === "typed" ? "Entered by the board" : sources[0] === "statements" ? "From bank statements" : null;
};

/** "January to March", "January to March and May": runs of consecutive months, in order. */
export function monthRuns(months: readonly string[]): string {
  const name = (m: string) => monthName(m).split(" ")[0]!;
  const runs: string[][] = [];
  for (const m of months) {
    const last = runs.at(-1);
    if (last && shiftMonth(last.at(-1)!, 1) === m) last.push(m);
    else runs.push([m]);
  }
  const words = runs.map((r) => (r.length > 1 ? `${name(r[0]!)} to ${name(r.at(-1)!)}` : name(r[0]!)));
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? "");
}

/** The rows recorded money is made of. */
type RecordedRows = Pick<FinancesInput, "allocations" | "requestTypes" | "mode" | "expenses" | "coveredFees" | "funds">;

/** The recorded money the page counts, in and out: none of it inside a fund's opening balance. */
function countedEntries(input: RecordedRows): Entry[] {
  const income = incomeEntriesFromAllocations(input.allocations, input.requestTypes, input.mode ?? null);
  const spent = [...expenseEntries(input.expenses), ...(input.coveredFees ?? [])];
  return entriesSinceFundOpenings([...income, ...spent], input.funds, operatingFundOf(input.funds as never)) as Entry[];
}

/** The months ("YYYY-MM") with recorded money the page counts, whatever fund or viewer. */
export const recordedMoneyMonths = (input: RecordedRows): Set<string> => new Set(countedEntries(input).map(monthOf).filter(isMonth));

/** An expense that names a member of the community: its vendor is one or is called by a member's name, its typed vendor is one's name, or its title holds one (`people`). */
export function namesAnOwner(e: FinExpense, memberNames: ReadonlySet<string> = new Set(), people: RegExp | null = null): boolean {
  const ref = e.vendor_ref && typeof e.vendor_ref === "object" ? e.vendor_ref : null;
  if (ref && idOf(ref.hoa_member)) return true;
  const typed = String(e.vendor ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return (!!typed && memberNames.has(typed)) || namesOne(e.title, people) || namesOne(e.vendor, people) || (!!ref && namesOne(vendorLabel(ref), people));
}

/** Whether an entry's fund is one the viewer may see: every fund for the board, owner-visible ones for an owner. Before a community has any fund (they are seeded on first use) everything is Operating's. */
function inViewersFunds(funds: readonly FinFund[], owner: boolean): (e: LedgerEntry) => boolean {
  const operating = operatingFundOf(funds as never);
  const ids = new Set(funds.filter((f) => !owner || f.owner_visible).map((f) => f.id));
  return (e) => !funds.length || ids.has(String(e.fund ?? operating ?? ""));
}

/** Paid money dated before its fund's opening date: inside the opening balance, so Finances leaves it out. */
export function paidBeforeOpening(expenses: readonly FinExpense[], funds: FinFund[]): number {
  const paid = expenseEntries(expenses);
  const counted = new Set(entriesSinceFundOpenings(paid, funds, operatingFundOf(funds as never)));
  return dollars(paid.reduce((c, e) => (counted.has(e) ? c : c + cents(e.amount)), 0));
}

/**
 * The expenses an owner may read under a vendor's name, across all years: what
 * Finances counts for owners (paid, in a fund they see, not inside a fund's
 * opening balance), less any that names an owner.
 */
export function ownerVendorExpenses(input: { expenses: readonly FinExpense[]; funds: FinFund[]; memberNames: ReadonlySet<string> }): Array<LedgerEntry & { row: FinExpense }> {
  const people = peoplePattern(input.memberNames);
  const seen = expenseEntries(input.expenses).filter(inViewersFunds(input.funds, true));
  return (entriesSinceFundOpenings(seen, input.funds, operatingFundOf(input.funds as never)) as typeof seen).filter((e) => !namesAnOwner(e.row, input.memberNames, people));
}

// ── The reader ─────────────────────────────────────────────────────────────

/** Paid expenses as ledger entries, dated `paid_date ?? expense_date` (books rule 4), each carrying its row. */
function expenseEntries(expenses: readonly FinExpense[]): Array<LedgerEntry & { row: FinExpense }> {
  const out: Array<LedgerEntry & { row: FinExpense }> = [];
  for (const e of expenses) {
    if (e.status !== "paid") continue;
    const [entry] = expenseEntriesFromExpenses([
      { amount: e.amount as never, category: e.category ?? null, title: e.title ?? null, fund: idOf(e.fund), expense_date: e.paid_date ?? e.expense_date ?? null },
    ]);
    if (entry) out.push({ ...entry, row: e });
  }
  return out;
}

export type Entry = LedgerEntry & { row?: FinExpense };

/** The payments among these entries that cover many months. A name is given only to who may read it, and never an owner's. */
export function coveredPayments(entries: readonly Entry[], see: { named: boolean; memberNames: ReadonlySet<string>; people: RegExp | null }): CoveredPayment[] {
  return entries.flatMap((e) => {
    if (e.direction !== "out") return [];
    const months = e.covers ? e.covers.months : e.row ? spreadCents(cents(e.amount), monthsFromTo(e.row.covers_from, e.row.covers_to)) : [];
    if (months.length < 2) return [];
    const row: FinExpense = e.row ?? { id: "", vendor_ref: e.covers?.vendor ?? null };
    const ref = row.vendor_ref && typeof row.vendor_ref === "object" ? row.vendor_ref : null;
    const name = (ref ? vendorLabel(ref) : row.vendor) || null;
    const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
    return [{ paidOn: dayOf(e.date), category: e.category || "other", name: see.named && !(see.people && namesAnOwner(row, see.memberNames, see.people)) ? name : null, months: sorted }];
  });
}

const monthOf = (e: LedgerEntry): string => dayOf(e.date).slice(0, 7);

/**
 * The money the viewer may see, each month from its one source, and where each
 * month's money comes from: what Finances and Compare Years are both built on.
 * Money inside a fund's opening balance is not counted. What is counted decides
 * the sources, whatever fund or viewer: owners and the board read the same
 * source for a month.
 */
export function sourcedMoney(
  input: RecordedRows & Pick<FinancesInput, "viewer" | "typedMonths" | "pastYears" | "booksStart" | "totalsOnly">,
  opts: { today: string; fund: string | null }
) {
  const { today, fund } = opts;
  const operating = operatingFundOf(input.funds as never);
  const visible = inViewersFunds(input.funds, input.viewer === "owner");
  const counted = countedEntries(input);
  const typed = [...(input.typedMonths ?? [])].sort((a, b) => a.month.localeCompare(b.month));
  const typedSet = new Set(typed.map((m) => m.month));
  const recordedMonths = recordedMoneyMonths(input);
  const statementMonths = new Map<string, boolean>();
  for (const y of input.pastYears ?? []) for (const m of y.months ?? new Set(y.entries.map(monthOf))) statementMonths.set(m, y.shared !== false);
  const start = input.booksStart ? dayOf(input.booksStart) : null;
  const sourceOf = monthSourceOf({ today, start, recordsExpenses: !input.totalsOnly, typed: typedSet, recorded: recordedMonths, statements: statementMonths });

  // One source per month: the other sources' entries go before anything reads them.
  const from = (source: MonthSource) => (e: LedgerEntry) => sourceOf(monthOf(e)) === source;
  const liveAll = entriesForFund(counted.filter(from("recorded")), fund, operating).filter(visible) as Entry[];
  const pastAll = entriesForFund(
    [...(input.pastYears ?? []).flatMap((y) => y.entries.filter(from("statements"))), ...typed.flatMap((m) => monthEntries(m.month, m.lines))].map((e) => ({ ...e, category: e.direction === "in" ? (PAST_GROUP_TYPE[e.category] ?? e.category) : e.category })),
    fund,
    operating
  ).filter(visible) as Entry[];
  const all = [...liveAll, ...pastAll];
  return { counted, typed, typedSet, recordedMonths, statementMonths, start, sourceOf, all };
}

export function buildFinances(input: FinancesInput): FinancesAnswer {
  const owner = input.viewer === "owner";
  const startMonth = startMonthFrom(input.startMonth);
  const today = dayOf(input.today);
  const currentYear = fiscalYearOf(today, startMonth);
  // A Records community opens on its newest typed year, unless this one still has money recorded before it moved down.
  const spentThisYear = input.expenses.some((e) => e.paid_date && fiscalYearOf(dayOf(e.paid_date), startMonth) === currentYear);
  const firstYear = input.totalsOnly && input.typedMonths?.length && !spentThisYear ? Math.max(...input.typedMonths.map((m) => monthYear(m.month, startMonth))) : currentYear;
  const year = Number.isInteger(input.year) && input.year ? input.year : firstYear;
  const operating = operatingFundOf(input.funds as never);

  // The viewer's funds: owners see owner-visible funds only.
  const funds = owner ? input.funds.filter((f) => f.owner_visible) : input.funds;
  const fundIds = new Set(funds.map((f) => f.id));
  const fund = input.fund && fundIds.has(input.fund) ? input.fund : null;
  const visible = inViewersFunds(input.funds, owner);
  const memberNames = input.memberNames ?? new Set<string>();
  const people = owner ? peoplePattern(memberNames) : null;

  const { counted, typed, typedSet, recordedMonths, statementMonths, start, sourceOf, all } = sourcedMoney(input, { today, fund });

  // The period: one month, or the year up to today and to the last month that has a source. A year with none keeps its calendar.
  const range = fiscalYearRange(year, startMonth);
  const months = fiscalMonths(year, startMonth);
  const hasSource = (m: string) => (sourceOf(m) ?? "none") !== "none";
  const lastSourced = months.filter(hasSource).at(-1) ?? null;
  const asked = input.month && months.includes(input.month) ? input.month : null;
  let period: FinancesPeriod;
  if (asked) period = { kind: "month", start: `${asked}-01`, end: lastDayOf(asked), month: asked };
  else {
    const ends = [range.end, ...(year === currentYear ? [today] : []), ...(lastSourced ? [monthEnd(lastSourced)] : [])];
    const end = ends.sort()[0]!;
    period = { kind: year === currentYear || end < range.end ? "year_to_date" : "year", start: range.start, end, month: null };
  }
  const periodMonths = asked ? [asked] : months.filter((m) => `${m}-01` <= period.end);
  const sourced = periodMonths.filter(hasSource);
  const recordedIn = new Set(sourced.filter((m) => sourceOf(m) === "recorded"));
  /** Months whose figures have no rows behind them. */
  const totalsMonths = sourced.filter((m) => !recordedIn.has(m));
  /** No month of the period has recorded rows to open. */
  const fromTotals = totalsMonths.length > 0 && !recordedIn.size;
  const totalsOnly = fromTotals || !!input.totalsOnly;
  const inPeriod = all.filter((e) => within(e, period.start, period.end));
  const totals = summarize(inPeriod);

  // The budget covers the months that have a source; a year with none at all is budgeted through the period's end (a year before it started has none).
  const throughMonth = period.end < range.start ? -1 : fiscalMonthIndex(period.end.slice(0, 7), startMonth);
  const budgetPeriod: BudgetPeriod | null = lastSourced
    ? sourced.length
      ? { kind: "months", indexes: sourced.map((m) => months.indexOf(m)) }
      : null
    : asked
      ? { kind: "month", index: months.indexOf(asked) }
      : throughMonth >= 0
        ? { kind: "to_date", through: throughMonth }
        : null;

  // The viewer's budgets for the view: owners adopted only; one fund's, or every visible fund's.
  const budgets = (input.budgets ?? []).filter((b) => {
    if (owner && b.state !== "adopted") return false;
    const f = idOf(b.fund) ?? operating;
    if (!f || !fundIds.has(f)) return false;
    return !fund || f === fund;
  });
  // One line per category, as the Budget screen reads them: two people adding one at once must not budget it twice.
  const lines = budgets.flatMap((b) => normalizeBudgetLines(b.lines));
  const hasBudget = budgets.length > 0 && !!budgetPeriod;
  const budgetOut = hasBudget ? budgetByCategory(lines, budgetPeriod!, "expense") : null;
  const budgetIn = hasBudget ? budgetByCategory(lines, budgetPeriod!, "income") : null;
  let budget: FinancesBudgetFigure | null = null;
  if (hasBudget) {
    const expense = budgetTotal(lines, budgetPeriod!, "expense");
    const difference = dollars(cents(expense) - cents(totals.totalExpense));
    budget = {
      draft: budgets.some((b) => b.state !== "adopted"),
      expense,
      income: budgetTotal(lines, budgetPeriod!, "income"),
      difference,
      status: difference > 0 ? "under" : difference < 0 ? "over" : "on",
    };
  }

  // Twelve months, the whole fiscal year.
  const monthMap = new Map(months.map((m) => [m, { income: 0, expense: 0 }]));
  for (const e of all) {
    if (!within(e, range.start, range.end)) continue;
    const b = monthMap.get(monthKey(dayOf(e.date)));
    if (!b) continue;
    if (e.direction === "in") b.income += cents(e.amount);
    else b.expense += cents(e.amount);
  }
  // Typed over recorded: said only for money in funds this viewer sees.
  const seenRecorded = new Set(counted.filter(visible).map(monthOf));
  const monthRows = months.map((m): FinancesMonth => ({
    month: m,
    label: SHORT[Number(m.slice(5, 7)) - 1]!,
    income: dollars(monthMap.get(m)!.income),
    expense: dollars(monthMap.get(m)!.expense),
    source: sourceOf(m),
    overRecorded: typedSet.has(m) && seenRecorded.has(m),
    ownersSee: sourceOf(m) !== "statements" || statementMonths.get(m) === true,
  }));

  // Money out by category, with the budget for the period; a budgeted category with no spending shows at zero.
  const cats = byCategory(inPeriod, "out");
  const catRows: FinancesCategoryRow[] = cats.map((c) => ({
    category: c.category,
    label: categoryLabel(c.category),
    total: c.total,
    budget: budgetOut ? (budgetOut.get(c.category) ?? 0) : null,
  }));
  if (budgetOut) {
    for (const [category, amount] of budgetOut) {
      if (!catRows.some((r) => r.category === category)) catRows.push({ category, label: categoryLabel(category), total: 0, budget: amount });
    }
  }

  // By vendor: the directory vendor; typed-only is "No vendor yet"; top ten, then everyone else.
  let byVendor: FinancesVendorRow[] | null = null;
  /** A row's opaque `key` → the group it stands for (a vendor id, "~no_vendor", "~owner_refunds"); "everyone else" has none. */
  const rowGroup = new Map<string, string>();
  if ((!owner || input.ownersSeeVendors) && !totalsOnly) {
    const groups = new Map<string, { vendorId: string | null; name: string; kind: FinancesVendorRow["kind"]; c: number }>();
    const add = (key: string, row: { vendorId: string | null; name: string; kind: FinancesVendorRow["kind"] }, c: number) => {
      const g = groups.get(key) ?? { ...row, c: 0 };
      g.c += c;
      groups.set(key, g);
    };
    for (const e of inPeriod) {
      if (e.direction !== "out") continue;
      const c = cents(e.amount);
      if (owner && "coveredFee" in e) add("~no_vendor", { vendorId: null, name: "No vendor yet", kind: "no_vendor" }, c);
      if (!e.row) continue;
      if (owner && namesAnOwner(e.row, memberNames, people)) {
        add("~owner_refunds", { vendorId: null, name: "Refunds to owners", kind: "owner_refunds" }, c);
        continue;
      }
      const ref = e.row.vendor_ref && typeof e.row.vendor_ref === "object" ? e.row.vendor_ref : null;
      const refId = idOf(e.row.vendor_ref);
      if (refId) add(refId, { vendorId: refId, name: vendorLabel(ref), kind: "vendor" }, c);
      else add("~no_vendor", { vendorId: null, name: "No vendor yet", kind: "no_vendor" }, c);
    }
    const named = [...groups.entries()].filter(([, g]) => g.kind === "vendor").sort(([ka, a], [kb, b]) => b.c - a.c || a.name.localeCompare(b.name) || (ka < kb ? -1 : 1));
    const rest = named.slice(10).reduce((s, [, g]) => s + g.c, 0);
    const rows: Array<{ group: string | null; vendorId: string | null; kind: FinancesVendorRow["kind"]; name: string; c: number }> = named
      .slice(0, 10)
      .map(([k, g]) => ({ group: k, vendorId: g.vendorId, kind: g.kind, name: g.name, c: g.c }));
    if (rest) rows.push({ group: null, vendorId: null, kind: "everyone_else", name: "Everyone else", c: rest });
    for (const k of ["~owner_refunds", "~no_vendor"]) {
      const g = groups.get(k);
      if (g) rows.push({ group: k, vendorId: null, kind: g.kind, name: g.name, c: g.c });
    }
    // Covered online payment fees have no expense behind them, and so no vendor. An owner reads them inside "No vendor yet", never apart (docs/spec-payout-clarity.md §6.4).
    const fees = owner ? 0 : inPeriod.reduce((c, e) => ("coveredFee" in e ? c + cents(e.amount) : c), 0);
    if (fees) rows.push({ group: null, vendorId: null, kind: "fees", name: "Online payment fees", c: fees });
    const unnamed = inPeriod.reduce((c, e) => (e.direction === "out" && !recordedIn.has(monthOf(e)) ? c + cents(e.amount) : c), 0);
    if (unnamed) rows.push({ group: null, vendorId: null, kind: "totals_only", name: `${monthRuns(totalsMonths)}, totals only`, c: unnamed });
    byVendor = rows.map((r, i) => {
      const key = `v${i}`;
      if (r.group) rowGroup.set(key, r.group);
      return { key, vendorId: r.vendorId, kind: r.kind, name: r.name, total: dollars(r.c) };
    });
  }

  // Income by type: owners by group (Fees one figure); the board with fee types apart.
  const incomeCents = new Map<string, { label: string; group: string; c: number }>();
  for (const e of inPeriod) {
    if (e.direction !== "in") continue;
    const unlabelled = e.category === "not_labelled";
    const group = unlabelled ? "other" : incomeGroupOf(e.category);
    // Statements and typed months know only the group: one Fees figure, for the board too, once the period has any.
    const apart = !owner && group === "fees" && !totalsMonths.length;
    const key = unlabelled ? e.category : apart ? e.category : group;
    const label = unlabelled ? categoryLabel(e.category) : apart ? (BOARD_TYPE_LABELS[e.category] ?? "Fees") : INCOME_GROUPS.find((g) => g.key === group)!.label;
    const row = incomeCents.get(key) ?? { label, group, c: 0 };
    row.c += cents(e.amount);
    incomeCents.set(key, row);
  }
  const incomeByType = [...incomeCents]
    .map(([key, r]) => ({ key, label: r.label, group: r.group, total: dollars(r.c) }))
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));

  // This year and last: the same span of last year (the same months, or the same month), over the months with records in both.
  const shift = (day: string) => `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`;
  const lastStart = shift(period.start);
  // A span that ends with its month ends with last year's too, February's 29th included.
  const lastEnd = period.end === lastDayOf(period.end.slice(0, 7)) ? lastDayOf(shift(period.end).slice(0, 7)) : shift(period.end);
  const comparedMonths = sourced.filter((m) => hasSource(shiftMonth(m, -12)));
  const compared = new Set([...comparedMonths, ...comparedMonths.map((m) => shiftMonth(m, -12))]);
  const lastPeriod = all.filter((e) => within(e, lastStart, lastEnd) && compared.has(monthOf(e)));
  const lastCats = new Map(byCategory(lastPeriod, "out").map((c) => [c.category, c.total]));
  const thisCats = new Map(byCategory(inPeriod.filter((e) => compared.has(monthOf(e))), "out").map((c) => [c.category, c.total]));
  const yoyKeys = [...new Set([...thisCats.keys(), ...lastCats.keys()])];
  const thisYearAndLast = yoyKeys
    .map((category) => ({ category, label: categoryLabel(category), thisYear: thisCats.get(category) ?? 0, lastYear: lastCats.get(category) ?? 0 }))
    .sort((a, b) => b.thisYear - a.thisYear || b.lastYear - a.lastYear);

  // The years: the current one, every one with entries, and every one with typed or statement months in use.
  const years = new Set<number>([currentYear, ...[...typedSet, ...statementMonths.keys()].filter((m) => ["typed", "statements"].includes(sourceOf(m) ?? "")).map((m) => monthYear(m, startMonth))]);
  for (const e of all) {
    const d = dayOf(e.date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) years.add(fiscalYearOf(d, startMonth));
  }
  const yearSources: Record<number, MonthSource[]> = {};
  for (const y of new Set([...years, year])) yearSources[y] = [...new Set(fiscalMonths(y, startMonth).filter(hasSource).map((m) => sourceOf(m)!))];
  // A tapped category's lines.
  let detail: FinancesLine[] | null = null;
  if (input.category || (input.vendor && (!owner || input.ownersSeeVendors))) {
    const vendorNames = owner && !input.ownersSeeVendors ? namesPattern(input.vendorNames ?? []) : null;
    // The By-vendor group an expense falls in (same grouping as above); a row's key resolves to one group, so two vendors with the same label never share a list.
    const groupOf = (row: FinExpense): string => {
      if (owner && namesAnOwner(row, memberNames, people)) return "~owner_refunds";
      return idOf(row.vendor_ref) ?? "~no_vendor";
    };
    const wanted = input.vendor ? rowGroup.get(input.vendor) : undefined;
    const recorded = (totalsOnly ? [] : inPeriod)
      .filter((e) => e.direction === "out" && e.row && (!input.category || (e.category || "other") === input.category) && (!input.vendor || (wanted !== undefined && groupOf(e.row) === wanted)))
      .sort((a, b) => (dayOf(b.date) < dayOf(a.date) ? -1 : dayOf(b.date) > dayOf(a.date) ? 1 : 0))
      .map((e) => {
        const row = e.row!;
        const ref = row.vendor_ref && typeof row.vendor_ref === "object" ? row.vendor_ref : null;
        const vendorName = ref ? vendorLabel(ref) : row.vendor || null;
        if (!owner) return { date: dayOf(e.date), title: row.title || "Expense", amount: round2(e.amount), vendor: vendorName, expenseId: row.id };
        const refund = namesAnOwner(row, memberNames, people);
        // A title is typed, or defaults to the vendor's name: one that holds this vendor's name, or any the directory knows (a merged vendor's old one), must not show it while vendors are hidden from owners.
        const title = String(row.title || "Expense");
        const isVendorName = !input.ownersSeeVendors && (namesOne(title, vendorNames) || namesOne(title, namesPattern([ref?.company, ref?.name, row.vendor])));
        const line: FinancesLine = { date: dayOf(e.date), title: refund ? "Refund to an owner" : isVendorName ? expenseCategoryLabel(e.category) : title, amount: round2(e.amount) };
        if (input.ownersSeeVendors) line.vendor = refund ? null : vendorName;
        return line;
      });
    // The board's derived part first: one line per month, newest first (docs/spec-payout-clarity.md §6.4). An owner sees the category total only.
    const derived: FinancesLine[] = [];
    if (!owner && !totalsOnly && input.category) {
      const byMonth = new Map<string, { date: string; c: number; n: number }>();
      for (const e of inPeriod) {
        if (!("coveredFee" in e) || (e.category || "other") !== input.category) continue;
        const day = dayOf(e.date);
        const m = byMonth.get(monthKey(day)) ?? { date: day, c: 0, n: 0 };
        m.c += cents(e.amount);
        m.n += 1;
        if (day > m.date) m.date = day;
        byMonth.set(monthKey(day), m);
      }
      for (const [, m] of [...byMonth].sort(([a], [b]) => (a < b ? 1 : -1))) {
        derived.push({ date: m.date, title: `Online payment fees · ${m.n} ${m.n === 1 ? "payment" : "payments"}`, amount: dollars(m.c), payments: m.n });
      }
    }
    // Then one line for each month that has only its total.
    const monthTotals: FinancesLine[] = [];
    if (!totalsOnly && input.category && !input.vendor) {
      for (const m of [...totalsMonths].reverse()) {
        const c = inPeriod.reduce((s, e) => (e.direction === "out" && monthOf(e) === m && (e.category || "other") === input.category ? s + cents(e.amount) : s), 0);
        if (c) monthTotals.push({ date: `${m}-01`, title: `${monthName(m)}, total only`, amount: dollars(c), totalOf: m });
      }
    }
    detail = [...derived, ...recorded, ...monthTotals];
  }

  const covered = coveredPayments(all, { named: !owner || !!input.ownersSeeVendors, memberNames, people }).sort((a, b) => a.paidOn.localeCompare(b.paidOn));
  const prepaid = covered.flatMap((p) => {
    const note = prepaidNote(p, months);
    return note ? [{ category: p.category, note }] : [];
  });

  const spanOf = (start: string, end: string) => typed.filter((m) => `${m.month}-01` >= start && `${m.month}-01` <= end);
  // Months before a fund's opening that are typed or from statements are shown, so there is nothing to say about them.
  const openings = funds
    .filter((f) => (!fund || f.id === fund) && dayOf(f.opening_balance_date) > period.start && !totalsMonths.some((m) => `${m}-01` < dayOf(f.opening_balance_date)))
    .map((f) => ({ name: f.name || (f.kind === "operating" ? "Operating" : "Fund"), date: dayOf(f.opening_balance_date) }));

  // Where the balances do not meet (§2.4): for a month, at both its ends. With one fund picked there is nothing to compare: accounts are not funds.
  let gaps: MonthGap[] = [];
  if (!fund && sourced.length) {
    const firstMonth = [...typedSet, ...statementMonths.keys(), ...recordedMonths, ...(start ? [start.slice(0, 7)] : [])].filter(hasSource).sort()[0] ?? null;
    const meets = asked ? [asked, ...(hasSource(shiftMonth(asked, 1)) || months.some((m) => m > asked && hasSource(m)) ? [shiftMonth(asked, 1)] : [])] : periodMonths;
    gaps = monthGaps(meets, sourceOf, firstMonth, {
      typed: new Map(
        typed.map((m) => {
          const sum = (kind: MonthLine["kind"]) => m.lines.reduce((c, l) => (l.kind === kind ? c + cents(l.amount) : c), 0);
          return [m.month, { closingCents: cents(m.closingBalance), inCents: sum("income"), outCents: sum("expense") }];
        })
      ),
      statements: input.balances?.statements ?? [],
      rows: input.balances?.rows ?? [],
      books: input.balances?.books ?? null,
      quickbooksLeads: !!input.quickbooksLeads,
      recorded: counted.map((e) => ({ date: dayOf(e.date), cents: e.direction === "in" ? cents(e.amount) : -cents(e.amount) })),
    });
    if (owner) gaps = gapsForOwner(gaps, input.funds.every((f) => !!f.owner_visible));
  }
  const typedIn = spanOf(period.start, period.end);

  return {
    viewer: input.viewer,
    year,
    yearLabel: fiscalYearLabel(year, startMonth),
    years: [...years].sort((a, b) => b - a),
    yearSources,
    gaps,
    comparedMonths,
    comparedFromTotals: {
      thisYear: comparedMonths.some((m) => sourceOf(m) !== "recorded"),
      lastYear: comparedMonths.some((m) => sourceOf(shiftMonth(m, -12)) !== "recorded"),
    },
    typedMonths: typedIn.length ? typedIn.map((m) => ({ month: m.month, label: monthName(m.month), closingBalance: m.closingBalance, statement: m.statement })) : null,
    totalsOnly,
    startMonth,
    fund,
    funds: funds.map((f) => ({ id: f.id, name: f.name || (f.kind === "operating" ? "Operating" : "Fund"), kind: f.kind || "other" })),
    period,
    openings,
    moneyIn: totals.totalIncome,
    moneyOut: totals.totalExpense,
    net: totals.net,
    budget,
    months: monthRows,
    byCategory: catRows.sort((a, b) => b.total - a.total || (b.budget ?? 0) - (a.budget ?? 0)),
    byVendor,
    incomeByType,
    incomeBudget: budgetIn ? Object.fromEntries(budgetIn) : null,
    thisYearAndLast,
    atBankNoCategory: !owner && !fromTotals && input.bankRows ? bankRowsWithoutCategory(input.bankRows.filter((r) => !totalsMonths.includes(dayOf(r.date).slice(0, 7))), period.start, period.end) : null,
    quickbooksLeads: !!input.quickbooksLeads && recordedIn.size > 0,
    prepaid,
    covered: owner ? null : covered,
    lines: detail,
  };
}
