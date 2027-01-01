// Financial reporting — pure, framework-agnostic aggregation over the org's
// money-in (paid payment_requests) and money-out (payment_expenses) records.
// No Directus, no Vue, no `new Date()` without an argument — every time-relative
// calculation takes an explicit `asOf`, so the whole module is deterministic and
// trivially unit-testable. The Finances admin page feeds real rows through the
// adapters below and renders the results.

import { isCountedMoney, openCharges, owedCents } from "../money/summary";
import { isBankMove } from "../funds/bank-move";

export type FlowDirection = "in" | "out";

export interface PastVendor {
  id: string;
  company?: string | null;
  name?: string | null;
  hoa_member?: string | { id?: unknown } | null;
}

/** A normalized money movement. Income and expense both reduce to this shape. */
export interface LedgerEntry {
  /** ISO date/datetime string. */
  date: string;
  direction: FlowDirection;
  /** Positive dollar amount. */
  amount: number;
  /** Income category (request_type) or expense category. */
  category: string;
  label?: string;
  /** The fund the money belongs to; null/absent reads as Operating. */
  fund?: string | null;
  /** A past year's payment that covers many months (core/shared/finance/covered-months.ts). It changes no figure here. */
  /** A past year's line, when the reader asked for its detail (Compare Years): its bank row and who was paid. */
  past?: { row: string; vendor: PastVendor | null };
  covers?: { months: ReadonlyArray<{ month: string; cents: number }>; vendor: PastVendor | null };
}

export interface MonthlyBucket {
  /** "YYYY-MM" (UTC). */
  month: string;
  income: number;
  expense: number;
  net: number;
  /** Opening balance + cumulative net through the end of this month. */
  runningBalance: number;
}

export interface CategoryTotal {
  category: string;
  total: number;
  /** Share of the direction's total, 0–1. */
  share: number;
}

export interface LedgerSummary {
  totalIncome: number;
  totalExpense: number;
  net: number;
  /** Loan money received, less principal repaid: in the balance, never income or expense. */
  loanMoney: number;
  entryCount: number;
  /** The org's opening balance (0 when unset). */
  openingBalance: number;
  /** openingBalance + net + loanMoney — the balance the running series ends on. */
  closingBalance: number;
}

/**
 * Where the running balance starts. A community migrating in from a bank
 * statement or a previous system strikes a balance on a date; everything the
 * app knows about from before that date is already inside `openingBalance`, so
 * it must be excluded from the series or it would be counted twice.
 */
export interface OpeningBalanceOpts {
  openingBalance?: number;
  /** ISO date the balance was struck. Entries strictly before it are dropped. */
  openingBalanceAsOf?: string | null;
}

/**
 * Coerce a money value to a number. **Directus serializes `decimal` columns as
 * strings** ("600.75"), and every amount reaching this module comes from one:
 * `payment_expenses.amount`, `payment_requests.amount*`, and the org's
 * `opening_balance`. Left as a string, `total += amount` concatenates and
 * `round2` then yields NaN — which the UI renders as a silent $0.00.
 */
const toAmount = (v: unknown): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : 0;
};

export interface DelinquencyRow {
  memberId: string;
  memberName: string;
  /** Not yet past due (or no due date). */
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
  outstanding: number;
  /** ISO date of the oldest unpaid due date, or null. */
  oldestDueDate: string | null;
}

export interface DelinquencyReport {
  rows: DelinquencyRow[];
  totals: {
    current: number;
    d1_30: number;
    d31_60: number;
    d61_90: number;
    d90_plus: number;
    outstanding: number;
  };
}

const MS_PER_DAY = 86_400_000;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** "YYYY-MM" bucket key in UTC. Returns "" for unparseable input. */
export function monthKey(dateISO: string | null | undefined): string {
  if (!dateISO) return "";
  const d = new Date(dateISO);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Whole days from `dueISO` to `asOfISO` (positive = overdue). Null if unparseable. */
export function daysOverdue(
  dueISO: string | null | undefined,
  asOfISO: string
): number | null {
  if (!dueISO) return null;
  const due = new Date(dueISO);
  const asOf = new Date(asOfISO);
  if (Number.isNaN(due.getTime()) || Number.isNaN(asOf.getTime())) return null;
  return Math.floor((asOf.getTime() - due.getTime()) / MS_PER_DAY);
}

/**
 * Drop entries that predate the opening balance's as-of date — they are
 * already baked into that number. No as-of date means "the opening balance
 * covers everything before the first record we have", so nothing is dropped.
 * Entries dated exactly on the as-of date are kept (the balance is struck at
 * the start of that day).
 */
export function entriesSinceOpening(
  entries: LedgerEntry[],
  opts: OpeningBalanceOpts = {}
): LedgerEntry[] {
  const asOf = opts.openingBalanceAsOf ? new Date(opts.openingBalanceAsOf) : null;
  if (!asOf || Number.isNaN(asOf.getTime())) return entries;
  return entries.filter((e) => {
    const d = new Date(e.date);
    // Unparseable dates are left in place; the month bucketers skip them.
    return Number.isNaN(d.getTime()) || d.getTime() >= asOf.getTime();
  });
}

export function summarize(
  entries: LedgerEntry[],
  opts: OpeningBalanceOpts = {}
): LedgerSummary {
  const scoped = entriesSinceOpening(entries, opts);
  let totalIncome = 0;
  let totalExpense = 0;
  let loanMoney = 0;
  for (const e of scoped) {
    if (isLoanMoney(e)) {
      loanMoney += signed(e);
      continue;
    }
    if (e.direction === "in") totalIncome += e.amount;
    else totalExpense += e.amount;
  }
  const opening = toAmount(opts.openingBalance);
  const net = totalIncome - totalExpense;
  return {
    totalIncome: round2(totalIncome),
    totalExpense: round2(totalExpense),
    net: round2(net),
    loanMoney: round2(loanMoney),
    entryCount: scoped.length,
    openingBalance: round2(opening),
    closingBalance: round2(opening + net + loanMoney),
  };
}

/**
 * Month-by-month income / expense / net with a cumulative running balance.
 * Only months that have at least one entry are emitted, sorted ascending.
 */
export function monthlySeries(
  entries: LedgerEntry[],
  opts: OpeningBalanceOpts = {}
): MonthlyBucket[] {
  const map = new Map<string, { income: number; expense: number; loans: number }>();
  for (const e of entriesSinceOpening(entries, opts)) {
    const key = monthKey(e.date);
    if (!key) continue;
    const bucket = map.get(key) || { income: 0, expense: 0, loans: 0 };
    if (isLoanMoney(e)) bucket.loans += signed(e);
    else if (e.direction === "in") bucket.income += e.amount;
    else bucket.expense += e.amount;
    map.set(key, bucket);
  }

  let running = toAmount(opts.openingBalance);
  return [...map.keys()]
    .sort()
    .map((month) => {
      const { income, expense, loans } = map.get(month)!;
      const net = income - expense;
      running += net + loans;
      return {
        month,
        income: round2(income),
        expense: round2(expense),
        net: round2(net),
        runningBalance: round2(running),
      };
    });
}

/** Totals per category for one direction, sorted by total descending. */
export function byCategory(
  entries: LedgerEntry[],
  direction: FlowDirection
): CategoryTotal[] {
  const map = new Map<string, number>();
  let grand = 0;
  for (const e of entries) {
    if (e.direction !== direction || isLoanMoney(e)) continue;
    const cat = e.category || "other";
    map.set(cat, (map.get(cat) || 0) + e.amount);
    grand += e.amount;
  }
  return [...map.entries()]
    .map(([category, total]) => ({
      category,
      total: round2(total),
      share: grand > 0 ? total / grand : 0,
    }))
    .sort((a, b) => b.total - a.total);
}

// ── Adapters: real rows → LedgerEntry[] ────────────────────────────────────
// Kept structural (not tied to the full Directus interfaces) so they stay easy
// to test and don't drag the type graph into a pure module.

export interface FundOpeningLike {
  id: string;
  kind?: string | null;
  status?: string | null;
  /** Directus decimals arrive as strings; anything else reads as 0. */
  opening_balance?: unknown;
  opening_balance_date?: string | null;
}

/**
 * Opening balance for the report, read from funds (docs/spec-funds.md Q10).
 * One fund: that fund's balance and date. All funds: the sum of every fund's
 * opening balance, so the report closes on the sum of the fund balances. Funds
 * strike their balances on different dates, so the all-funds as-of date is set
 * only when every fund shares one; otherwise it is null and the caller drops
 * each entry dated before its own fund's date with `entriesSinceFundOpenings`.
 * Without funds it is 0, the pre-existing "unset" behaviour.
 */
export function openingBalanceFromFunds(
  funds: readonly FundOpeningLike[] | null | undefined,
  fundId?: string | null
): Required<OpeningBalanceOpts> {
  const list = funds || [];
  if (fundId) {
    const fund = list.find((f) => f.id === fundId);
    return {
      openingBalance: toAmount(fund?.opening_balance),
      openingBalanceAsOf: fund?.opening_balance_date || null,
    };
  }
  const cents = list.reduce((s, f) => s + Math.round(toAmount(f.opening_balance) * 100), 0);
  const dates = new Set(list.map((f) => (f.opening_balance_date ? String(f.opening_balance_date).slice(0, 10) : "")));
  const shared = dates.size === 1 ? [...dates][0] || null : null;
  return { openingBalance: cents / 100, openingBalanceAsOf: shared };
}

/**
 * Drop each entry dated before its own fund's opening-balance date (it is
 * already inside that fund's opening balance). Entries with no fund belong to
 * `operatingId`. A fund with no date keeps everything.
 */
export function entriesSinceFundOpenings(
  entries: LedgerEntry[],
  funds: readonly FundOpeningLike[] | null | undefined,
  operatingId: string | null
): LedgerEntry[] {
  const from = new Map((funds || []).map((f) => [f.id, f.opening_balance_date ? String(f.opening_balance_date).slice(0, 10) : null]));
  return entries.filter((e) => {
    const fund = e.fund ?? operatingId;
    const d = fund ? from.get(fund) : null;
    if (!d) return true;
    const day = String(e.date ?? "").slice(0, 10);
    return !day || day >= d;
  });
}

/** Money fields are `number | string` because Directus decimals arrive as strings. */
export type Money = number | string | null | undefined;

export interface ExpenseLike {
  category?: string | null;
  title?: string | null;
  amount?: Money;
  expense_date?: string | null;
  date_created?: string | null;
  fund?: string | { id: string } | null;
}

/** One payment_allocations row (money in, signed: refunds are negative). */
export interface AllocationLike {
  fund?: string | { id: string } | null;
  payment_request?: string | { id: string } | null;
  kind?: string | null;
  amount?: Money;
  date?: string | null;
  /** Read with `method` to leave credit memos out (D-28). */
  transaction?: unknown;
}

const idOf = (r: string | { id: string } | null | undefined): string | null =>
  r == null ? null : typeof r === "string" ? r : r.id ?? null;

/**
 * Income from allocations: what was actually received, when it was received.
 * A partial payment counts the day it landed, a payment spread over months
 * lands in each month, and a refund is a negative entry that nets income down
 * in the month it was refunded. Category is the charge's request type
 * (`requestTypes` maps charge id to type); money with no charge is "credit".
 * `credit_applied` rows are skipped: they move credit onto a charge and add no
 * cash (the credit's own row counted when it arrived).
 */
export function incomeEntriesFromAllocations(
  allocations: AllocationLike[],
  requestTypes: ReadonlyMap<string, string | null | undefined> = new Map(),
  /** The community's Stripe mode; null/absent keeps every mode (no mode known). */
  mode: "test" | "live" | null = null
): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  for (const a of allocations) {
    if (a.kind === "credit_applied") continue;
    // Settled, not a credit memo (D-28), this community's mode: the rule collected shares.
    if (!isCountedMoney(a, mode)) continue;
    const amount = toAmount(a.amount);
    if (!amount || !a.date) continue;
    const charge = idOf(a.payment_request);
    out.push({
      date: a.date,
      direction: "in",
      amount,
      category: charge ? requestTypes.get(charge) || "other" : "credit",
      fund: idOf(a.fund),
    });
  }
  return out;
}

/**
 * One fund's entries; no `fundId` keeps all. Entries with no fund belong to
 * `operatingId`.
 */
export function entriesForFund(
  entries: LedgerEntry[],
  fundId: string | null | undefined,
  operatingId: string | null
): LedgerEntry[] {
  if (!fundId) return entries;
  return entries.filter((e) => (e.fund ?? operatingId) === fundId);
}

/** One `fund_transfers` row as the report reads it. */
export interface TransferLike {
  from_fund?: string | { id: string } | null;
  to_fund?: string | { id: string } | null;
  amount?: Money;
  status?: string | null;
  date?: string | null;
  kind?: string | null;
}

/**
 * One fund's done transfers as entries (never a bank move, `isBankMove`): a transfer into `fundId` is money in
 * (`transfer_in`), one out of it money out (`transfer_out`), each tagged with
 * that fund so `entriesForFund` and `entriesSinceFundOpenings` treat it like
 * any other entry. No `fundId` (all funds) gives none: across every fund a
 * transfer nets to zero and is neither income nor expense. A null side reads
 * as `operatingId`; a transfer from a fund to itself gives none.
 */
export function transferEntriesForFund(
  transfers: TransferLike[],
  fundId: string | null | undefined,
  operatingId: string | null
): LedgerEntry[] {
  if (!fundId) return [];
  const out: LedgerEntry[] = [];
  for (const t of transfers) {
    if (t.status !== "done" || !t.date || isBankMove(t)) continue;
    const amount = toAmount(t.amount);
    if (amount <= 0) continue;
    const from = idOf(t.from_fund ?? null) ?? operatingId;
    const to = idOf(t.to_fund ?? null) ?? operatingId;
    if (from === to) continue;
    if (to === fundId) out.push({ date: t.date, direction: "in", amount, category: "transfer_in", fund: fundId });
    else if (from === fundId) out.push({ date: t.date, direction: "out", amount, category: "transfer_out", fund: fundId });
  }
  return out;
}

const LOAN_RECEIVED = "loan_received";
const LOAN_REPAID = "loan_repaid";
const isLoanMoney = (e: LedgerEntry) => e.category === LOAN_RECEIVED || e.category === LOAN_REPAID;
const signed = (e: LedgerEntry) => (e.direction === "in" ? e.amount : -e.amount);

/** Bank loan money (`loanMoneyRows`) as entries: it moves the balance and is neither income nor expense. */
export function loanEntriesFromMoney(loans: ReadonlyArray<{ fund: string | null; date: string | null; amount: number }>): LedgerEntry[] {
  return loans.flatMap((l): LedgerEntry[] =>
    l.date && l.amount ? [{ date: l.date, direction: l.amount > 0 ? "in" : "out", amount: Math.abs(l.amount), category: l.amount > 0 ? LOAN_RECEIVED : LOAN_REPAID, fund: l.fund }] : [],
  );
}

/** Expense entries — every recorded expense is money out, dated by expense_date. */
export function expenseEntriesFromExpenses(expenses: ExpenseLike[]): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  for (const e of expenses) {
    const amount = toAmount(e.amount);
    if (amount <= 0) continue;
    const date = e.expense_date || e.date_created;
    if (!date) continue;
    out.push({
      date,
      direction: "out",
      amount,
      category: e.category || "other",
      label: e.title || undefined,
      fund: idOf(e.fund),
    });
  }
  return out;
}

// ── Delinquency aging ──────────────────────────────────────────────────────

export interface OutstandingRequestLike {
  member?: unknown;
  amount?: Money;
  amount_paid?: Money;
  amount_remaining?: Money;
  due_date?: string | null;
  status?: string | null;
  source?: unknown;
}

const emptyBuckets = () => ({
  current: 0,
  d1_30: 0,
  d31_60: 0,
  d61_90: 0,
  d90_plus: 0,
  outstanding: 0,
});

/**
 * Aging report over outstanding requests, bucketed by how far past due each is
 * as of `asOf`. `resolveMember` maps a request's member field to a stable id +
 * display name (the caller knows whether member is an id or an expanded object).
 */
export function delinquencyAging(
  requests: OutstandingRequestLike[],
  asOf: string,
  resolveMember: (member: unknown) => { id: string; name: string },
  /** `leads`: QuickBooks leads, so the app's own charges are left out (`openCharges`). */
  opts: { leads?: boolean } = {},
): DelinquencyReport {
  const rows = new Map<string, DelinquencyRow>();
  const totals = emptyBuckets();

  // The open test and the owed amount are the Money hub's (`openCharges`, `owedCents`).
  for (const r of openCharges(requests, opts)) {
    const remaining = owedCents(r) / 100;

    const { id, name } = resolveMember(r.member);
    const row =
      rows.get(id) || ({ memberId: id, memberName: name, ...emptyBuckets(), oldestDueDate: null } as DelinquencyRow);

    const overdue = daysOverdue(r.due_date, asOf);
    let bucket: keyof ReturnType<typeof emptyBuckets>;
    if (overdue == null || overdue <= 0) bucket = "current";
    else if (overdue <= 30) bucket = "d1_30";
    else if (overdue <= 60) bucket = "d31_60";
    else if (overdue <= 90) bucket = "d61_90";
    else bucket = "d90_plus";

    row[bucket] = round2(row[bucket] + remaining);
    row.outstanding = round2(row.outstanding + remaining);
    totals[bucket] = round2(totals[bucket] + remaining);
    totals.outstanding = round2(totals.outstanding + remaining);

    // Track the oldest actual due date among this member's overdue items.
    if (r.due_date && overdue != null && overdue > 0) {
      if (!row.oldestDueDate || new Date(r.due_date) < new Date(row.oldestDueDate)) {
        row.oldestDueDate = r.due_date;
      }
    }

    rows.set(id, row);
  }

  return {
    rows: [...rows.values()].sort((a, b) => b.outstanding - a.outstanding),
    totals,
  };
}

/**
 * One report from several (the per-fund tables of the receivables aging route):
 * a household's rows add up, the oldest due date wins, biggest first. Totals are
 * the tables' totals added, so the figure is the hub's outstanding to the cent.
 */
export function mergeAging(reports: readonly DelinquencyReport[]): DelinquencyReport {
  const rows = new Map<string, DelinquencyRow>();
  const totals = emptyBuckets();
  const KEYS = ["current", "d1_30", "d31_60", "d61_90", "d90_plus", "outstanding"] as const;
  for (const report of reports) {
    for (const k of KEYS) totals[k] = round2(totals[k] + report.totals[k]);
    for (const r of report.rows) {
      const row = rows.get(r.memberId) ?? ({ ...r, ...emptyBuckets(), oldestDueDate: null } as DelinquencyRow);
      for (const k of KEYS) row[k] = round2(row[k] + r[k]);
      if (r.oldestDueDate && (!row.oldestDueDate || r.oldestDueDate < row.oldestDueDate)) row.oldestDueDate = r.oldestDueDate;
      rows.set(r.memberId, row);
    }
  }
  return { rows: [...rows.values()].sort((a, b) => b.outstanding - a.outstanding), totals };
}

/**
 * What is past due as of `asOf` (a calendar day): the part of `delinquencyAging`
 * that is not `current`, a charge counting past due the day after its due day.
 * `count` is charges; `rows` groups the same past-due money by `resolve`
 * (a home, a household), biggest first.
 */
export function pastDueOf<R extends OutstandingRequestLike>(
  requests: readonly R[],
  asOf: string,
  resolve: (r: R) => { id: string; name: string } = () => ({ id: "all", name: "all" }),
  opts: { leads?: boolean } = {},
): { total: number; count: number; rows: Array<{ id: string; name: string; owed: number }> } {
  const byCharge = delinquencyAging(
    requests.map((r, i) => ({ ...r, member: i })),
    asOf,
    (i) => ({ id: String(i), name: "" }),
    opts,
  );
  const lateIdx = new Set(byCharge.rows.filter((row) => row.outstanding > row.current).map((row) => Number(row.memberId)));
  const late = requests.filter((_, i) => lateIdx.has(i));
  const grouped = delinquencyAging(late.map((r) => ({ ...r, member: r })), asOf, (r) => resolve(r as R), opts);
  return {
    total: round2(byCharge.totals.outstanding - byCharge.totals.current),
    count: late.length,
    rows: grouped.rows.map((row) => ({ id: row.memberId, name: row.memberName, owed: round2(row.outstanding - row.current) })),
  };
}

/** The home a charge is aged under: its unit, or "No home" (spec-payments-desk §17.4). */
export function agingUnitKey(r: { unit?: unknown }): { id: string; name: string } {
  const u = r.unit;
  if (!u) return { id: "none", name: "No home" };
  if (typeof u !== "object") return { id: String(u), name: "Home" };
  const { id, unit_number } = u as { id?: string; unit_number?: string | null };
  return { id: id ?? "none", name: unit_number ? `Unit ${unit_number}` : "Home" };
}

/** `delinquencyAging` by home instead of household; the totals are the same money. */
export function agingByUnit<R extends OutstandingRequestLike & { unit?: unknown }>(requests: R[], asOf: string, opts: { leads?: boolean } = {}): DelinquencyReport {
  return delinquencyAging(
    requests.map((r) => ({ ...r, member: r })),
    asOf,
    (r) => agingUnitKey(r as R),
    opts,
  );
}

/**
 * Aging per fund (docs/spec-receivables.md §5): `delinquencyAging` run once
 * per fund the outstanding requests belong to, a null fund reading as
 * Operating. `resolveKey` gets the whole request and names the row, so the
 * same call ages by member (`r.member`) or by unit (`r.unit`). Operating comes
 * first, then funds in the order they first appear; a fund with nothing
 * outstanding is left out.
 */
export function agingByFund<R extends OutstandingRequestLike & { fund?: unknown; unit?: unknown }>(
  requests: R[],
  asOf: string,
  resolveKey: (r: R) => { id: string; name: string },
  operatingFundId: string,
  opts: { leads?: boolean } = {},
): Array<{ fundId: string; report: DelinquencyReport }> {
  const groups = new Map<string, R[]>([[operatingFundId, []]]);
  for (const r of requests) {
    const f = r.fund;
    const fundId =
      (f && typeof f === "object" ? ((f as { id?: unknown }).id as string | undefined) : f ? String(f) : null) ||
      operatingFundId;
    const list = groups.get(fundId) ?? [];
    list.push(r);
    groups.set(fundId, list);
  }
  const out: Array<{ fundId: string; report: DelinquencyReport }> = [];
  for (const [fundId, list] of groups) {
    // The request rides in `member`'s place so the resolver sees all of it.
    const report = delinquencyAging(
      list.map((r) => ({ ...r, member: r })),
      asOf,
      (r) => resolveKey(r as R),
      opts,
    );
    if (report.rows.length) out.push({ fundId, report });
  }
  return out;
}

// ── CSV export ─────────────────────────────────────────────────────────────

/**
 * Moved to `shared/export/csv.ts` when the Data Trust export needed the same
 * writer. Re-exported here so the Finances tab's imports keep working.
 */
export { toCsv } from "../export/csv";
