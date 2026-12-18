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
import { monthEnd, monthEntries, monthName, monthYear, type MonthLine } from "../finance/month-totals";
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
  /** Shared past years (docs/plan-finance-dashboard.md §5): `pastYearFigures` entries per year. A year with live entries ignores its past one. */
  pastYears?: ReadonlyArray<{ year: number; entries: readonly LedgerEntry[] }>;
  /** Months the board typed that are in use (docs/spec-finance-dashboard.md §6): they supply their whole fiscal year, over recorded money and a past year alike. `statement` is the file's id, only when the viewer may open it. */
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
  kind: "vendor" | "everyone_else" | "no_vendor" | "owner_refunds";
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
}

export interface FinancesAnswer {
  viewer: FinancesViewer;
  year: number;
  /** "2027", or "FY 2027 · Jul–Jun". */
  yearLabel: string;
  /** The current year and every year with entries, newest first. */
  years: number[];
  /** Of `years`, those built from shared bank statements, not recorded money (tagged "From bank statements"; figures only). */
  pastYears: number[];
  /** Of `years`, those built from months the board typed (tagged "Entered by the board"; figures only). */
  typedYears: number[];
  /** A typed year's months inside the period, in order; null for any other year. */
  typedMonths: Array<{ month: string; label: string; closingBalance: number; statement: string | null }> | null;
  /** Last year is typed and some months of the compared span were not: the months that were. Null otherwise. */
  lastYearTyped: string[] | null;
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
  months: Array<{ month: string; label: string; income: number; expense: number }>;
  byCategory: FinancesCategoryRow[];
  /** Null for an owner when the community hides vendors. */
  byVendor: FinancesVendorRow[] | null;
  incomeByType: FinancesIncomeRow[];
  /** Budgeted money in for the period by `INCOME_GROUPS` key; null without a budget. */
  incomeBudget: Record<string, number> | null;
  /** This year's period by category beside the same months of last year. */
  thisYearAndLast: Array<{ category: string; label: string; thisYear: number; lastYear: number }>;
  /** Board only, with the bank feed: open money-out bank rows in the period. Null otherwise. */
  atBankNoCategory: { count: number; total: number } | null;
  quickbooksLeads: boolean;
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
export const yearSourceTag = (a: Pick<FinancesAnswer, "pastYears" | "typedYears">, year: number): string | null =>
  a.typedYears.includes(year) ? "Entered by the board" : a.pastYears.includes(year) ? "From bank statements" : null;

/** The fiscal years with a recorded expense the page counts: paid, and not inside a fund's opening balance. */
export function recordedExpenseYears(expenses: readonly FinExpense[], funds: FinFund[], startMonth: unknown): Set<number> {
  const counted = entriesSinceFundOpenings(expenseEntries(expenses), funds, operatingFundOf(funds as never));
  return new Set(counted.filter((e) => dayOf(e.date)).map((e) => fiscalYearOf(dayOf(e.date), startMonthFrom(startMonth))));
}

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

  // Every entry the viewer may see, across all years (the picker and last year read them).
  const income = incomeEntriesFromAllocations(input.allocations, input.requestTypes, input.mode ?? null);
  // Covered online payment fees join recorded spending before the typed-year and fund cuts, so a typed or shared year drops them like any row.
  const spent = [...expenseEntries(input.expenses), ...(input.coveredFees ?? [])];
  // A typed year is the typed months and nothing else: its recorded rows are left out before anything reads them.
  const typed = [...(input.typedMonths ?? [])].sort((a, b) => a.month.localeCompare(b.month));
  const typedYears = new Set(typed.map((m) => monthYear(m.month, startMonth)));
  const live = [...income, ...spent].filter((e) => !typedYears.has(fiscalYearOf(dayOf(e.date), startMonth)));
  const liveAll = entriesSinceFundOpenings(entriesForFund(live, fund, operating).filter(visible), input.funds, operating) as Array<LedgerEntry & { row?: FinExpense }>;
  // A shared past year stands in for a year with no recorded money; it is read as its own year and never summed with live ones. It lies before the books start, so the fund opening dates do not cut it.
  // Only money the page counts makes a year live: not a row before its fund's opening date, and whatever fund is picked.
  const liveYears = new Set(entriesSinceFundOpenings(live, input.funds, operating).map((e) => fiscalYearOf(dayOf(e.date), startMonth)));
  const pastUsed = (input.pastYears ?? []).filter((y) => !liveYears.has(y.year) && !typedYears.has(y.year));
  const pastAll = entriesForFund(
    [...pastUsed.flatMap((y) => [...y.entries]), ...typed.flatMap((m) => monthEntries(m.month, m.lines))].map((e) => ({ ...e, past: true, category: e.direction === "in" ? (PAST_GROUP_TYPE[e.category] ?? e.category) : e.category })),
    fund,
    operating
  ).filter(visible) as Array<LedgerEntry & { row?: FinExpense }>;
  const pastYearList = pastUsed.map((y) => y.year);
  const all = [...liveAll, ...pastAll];
  const isTyped = typedYears.has(year);
  /** Figures with no recorded rows behind them. */
  const fromStatements = pastYearList.includes(year) || isTyped;
  const totalsOnly = fromStatements || !!input.totalsOnly;

  // The period: a past year whole, the current year to today, or one month.
  const range = fiscalYearRange(year, startMonth);
  const months = fiscalMonths(year, startMonth);
  const asked = input.month && months.includes(input.month) ? input.month : null;
  let period: FinancesPeriod;
  if (asked) period = { kind: "month", start: `${asked}-01`, end: lastDayOf(asked), month: asked };
  else if (isTyped) {
    // A typed year runs to its last typed month, so the budget and last year cover the same months.
    const end = monthEnd(typed.filter((m) => monthYear(m.month, startMonth) === year).at(-1)!.month);
    period = { kind: end === range.end ? "year" : "year_to_date", start: range.start, end, month: null };
  } else if (year === currentYear) period = { kind: "year_to_date", start: range.start, end: today < range.end ? today : range.end, month: null };
  else period = { kind: "year", start: range.start, end: range.end, month: null };
  const inPeriod = all.filter((e) => within(e, period.start, period.end));
  const totals = summarize(inPeriod);

  // The budget period: the month, or every month through the period's end (a year before it started has none).
  const throughMonth = period.end < range.start ? -1 : fiscalMonthIndex(period.end.slice(0, 7), startMonth);
  const budgetPeriod: BudgetPeriod | null = asked
    ? { kind: "month", index: fiscalMonthIndex(asked, startMonth) }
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
  const monthRows = months.map((m) => ({
    month: m,
    label: SHORT[Number(m.slice(5, 7)) - 1]!,
    income: dollars(monthMap.get(m)!.income),
    expense: dollars(monthMap.get(m)!.expense),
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
      if (e.direction !== "out" || !e.row) continue;
      const c = cents(e.amount);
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
    // A past year knows only the group: Fees, for the board too.
    const apart = !owner && group === "fees" && !(e as { past?: boolean }).past;
    const key = unlabelled ? e.category : apart ? e.category : group;
    const label = unlabelled ? categoryLabel(e.category) : apart ? (BOARD_TYPE_LABELS[e.category] ?? "Fees") : INCOME_GROUPS.find((g) => g.key === group)!.label;
    const row = incomeCents.get(key) ?? { label, group, c: 0 };
    row.c += cents(e.amount);
    incomeCents.set(key, row);
  }
  const incomeByType = [...incomeCents]
    .map(([key, r]) => ({ key, label: r.label, group: r.group, total: dollars(r.c) }))
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));

  // This year and last: the same span of last year (the same months, or the same month).
  const shift = (day: string) => `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`;
  const lastStart = shift(period.start);
  // A span that ends with its month ends with last year's too, February's 29th included.
  const lastEnd = period.end === lastDayOf(period.end.slice(0, 7)) ? lastDayOf(shift(period.end).slice(0, 7)) : shift(period.end);
  const lastPeriod = all.filter((e) => within(e, lastStart, lastEnd));
  const lastCats = new Map(byCategory(lastPeriod, "out").map((c) => [c.category, c.total]));
  const yoyKeys = [...new Set([...cats.map((c) => c.category), ...lastCats.keys()])];
  const thisCats = new Map(cats.map((c) => [c.category, c.total]));
  const thisYearAndLast = yoyKeys
    .map((category) => ({ category, label: categoryLabel(category), thisYear: thisCats.get(category) ?? 0, lastYear: lastCats.get(category) ?? 0 }))
    .sort((a, b) => b.thisYear - a.thisYear || b.lastYear - a.lastYear);

  // The years: the current one and every one with entries.
  const years = new Set<number>([currentYear, ...pastYearList, ...typedYears]);
  for (const e of all) {
    const d = dayOf(e.date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) years.add(fiscalYearOf(d, startMonth));
  }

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
    detail = [...derived, ...recorded];
  }

  const spanOf = (start: string, end: string) => typed.filter((m) => `${m.month}-01` >= start && `${m.month}-01` <= end);
  const monthsIn = (start: string, end: string) => (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7)) + 1;
  const lastTyped = typedYears.has(year - 1) ? spanOf(lastStart, lastEnd) : null;

  // Statement years are not cut by the opening dates, so there is nothing to say.
  const openings = fromStatements
    ? []
    : funds
        .filter((f) => (!fund || f.id === fund) && dayOf(f.opening_balance_date) > period.start)
        .map((f) => ({ name: f.name || (f.kind === "operating" ? "Operating" : "Fund"), date: dayOf(f.opening_balance_date) }));

  return {
    viewer: input.viewer,
    year,
    yearLabel: fiscalYearLabel(year, startMonth),
    years: [...years].sort((a, b) => b - a),
    pastYears: pastYearList.sort((a, b) => b - a),
    typedYears: [...typedYears].sort((a, b) => b - a),
    typedMonths: isTyped ? spanOf(period.start, period.end).map((m) => ({ month: m.month, label: monthName(m.month), closingBalance: m.closingBalance, statement: m.statement })) : null,
    lastYearTyped: lastTyped && lastTyped.length < monthsIn(lastStart, lastEnd) ? lastTyped.map((m) => monthName(m.month)) : null,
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
    atBankNoCategory: !owner && !fromStatements && input.bankRows ? bankRowsWithoutCategory(input.bankRows, period.start, period.end) : null,
    quickbooksLeads: !!input.quickbooksLeads && !isTyped,
    lines: detail,
  };
}
