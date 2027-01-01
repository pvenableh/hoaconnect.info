/**
 * What a past year says about each fund, and the past year as ledger entries
 * (docs/spec-past-books.md §7.4, §7.5). Pure, in cents.
 *
 * Per fund, for the year:
 *
 *   on the first day      past_years.opening_funds (typed for the oldest year;
 *                         else what the earlier worksheet year should hold)
 *   + collected for it    confirmed owner payments with this fund, by the month
 *                         they were for (lines naming no month: the row's date)
 *   + other income        interest and other income
 *   − spent from it       expenses, bank fees, refunds to owners
 *   ± moved               transfers in and out of its accounts
 *   + loan money          money borrowed for it, less principal repaid
 *   = should hold at the end of the year
 *
 * A loan line is in the loan's fund (none: Operating) and is neither income
 * nor spending: it is left out of the year's ledger entries.
 *
 * A line with no fund counts for its account's fund, else Operating; an owner
 * payment with no fund is "not split" and counts for no fund. Paid ahead,
 * Not ours and Not explained yet count for none. Only confirmed lines count.
 */
import { fiscalYearOf } from "../finance/reports";
import { pastIncomeGroupOf } from "../finance/categories";
import type { LedgerEntry } from "../reporting/ledger";
import { LOAN_KINDS } from "./row-lines";
import { addTo, figure, unlabelledCents, type Figure, type PastBankRow } from "./past-summary";

export interface FiguresFund {
  id: string;
  name: string;
  kind: string | null;
}

export interface FiguresAccount {
  id: string;
  label: string;
  fundId: string | null;
}

export interface FundFiguresInput {
  year: number;
  startMonth: number;
  rows: readonly PastBankRow[];
  funds: readonly FiguresFund[];
  accounts: readonly FiguresAccount[];
  /** Every worksheet year, with what was typed for its first day. */
  years: ReadonlyArray<{ year: number; openingFunds: Record<string, number> | null }>;
  /** What the statements say each account held at the end of `year`. */
  accountClosing: ReadonlyMap<string, number | null>;
}

export type OpeningFrom = "typed" | "carried" | "none";

export interface FundFigure {
  fundId: string;
  name: string;
  kind: string | null;
  openingCents: number;
  openingFrom: OpeningFrom;
  collected: Figure;
  otherIncome: Figure;
  spent: Figure;
  moved: Figure;
  /** Loan money, less principal repaid; absent for a fund with none. */
  loan?: Figure;
  shouldHoldCents: number;
  /** The fund's own accounts. */
  accountIds: string[];
  /** What its own accounts held at the year's end; null with none, or one not proved. */
  heldCents: number | null;
  /** Accounts holding its money when it has none of its own (Operating's). */
  heldBy: string[];
  /** Should hold less what its own accounts hold: money another fund's account holds for it. */
  elsewhereCents: number;
}

export interface FundFigures {
  year: number;
  funds: FundFigure[];
  /** Owner payments confirmed with no fund: Split by Fund has not run on them. */
  notSplit: Figure;
  operatingFundId: string | null;
}

const monthYear = (month: string, startMonth: number) => fiscalYearOf(`${month}-01`, startMonth);

/** The Operating fund: kind `operating`, else the first fund. */
export const operatingOf = (funds: readonly FiguresFund[]): string | null => (funds.find((f) => f.kind === "operating") ?? funds[0])?.id ?? null;

/** One year's movement per fund (no opening), and the owner payments not split. */
function movement(rows: readonly PastBankRow[], year: number, startMonth: number, accountFund: (id: string | null) => string | null) {
  const per = new Map<string, { collected: Figure; otherIncome: Figure; spent: Figure; moved: Figure; loan?: Figure }>();
  const notSplit = figure();
  const of = (fundId: string) => {
    if (!per.has(fundId)) per.set(fundId, { collected: figure(), otherIncome: figure(), spent: figure(), moved: figure() });
    return per.get(fundId)!;
  };
  for (const r of rows) {
    const inYear = fiscalYearOf(r.date, startMonth) === year;
    for (const l of r.lines) {
      if (!l.confirmed) continue;
      if (l.kind === "owner_payment") {
        const parts = l.forMonths?.length ? l.forMonths.filter((m) => monthYear(m.month, startMonth) === year).map((m) => m.cents) : inYear ? [l.cents] : [];
        for (const cents of parts) {
          if (l.fundId) addTo(of(l.fundId).collected, r.id, cents);
          else addTo(notSplit, r.id, cents);
        }
        continue;
      }
      if (!inYear) continue;
      if (LOAN_KINDS.has(l.kind)) {
        const lent = l.fundId ?? accountFund(null);
        if (lent) addTo((of(lent).loan ??= figure()), r.id, l.cents);
        continue;
      }
      const fundId = l.fundId ?? accountFund(r.accountId);
      if (!fundId) continue;
      if (l.kind === "bank_interest" || l.kind === "other_income") addTo(of(fundId).otherIncome, r.id, l.cents);
      else if (l.kind === "expense" || l.kind === "bank_fee" || l.kind === "owner_refund") addTo(of(fundId).spent, r.id, l.cents);
      else if (l.kind === "transfer") addTo(of(accountFund(r.accountId) ?? fundId).moved, r.id, l.cents);
    }
  }
  return { per, notSplit };
}

/**
 * The fund figures of `year` (§7.4). The first day is typed for a year that
 * has it; else the earlier worksheet year's "should hold", worked out the
 * same way; else nothing.
 */
export function fundFigures(input: FundFiguresInput): FundFigures {
  const operatingFundId = operatingOf(input.funds);
  const fundOfAccount = new Map(input.accounts.map((a) => [a.id, a.fundId]));
  const accountFund = (id: string | null) => (id ? fundOfAccount.get(id) : null) ?? operatingFundId;
  const typed = new Map(input.years.map((y) => [y.year, y.openingFunds]));
  const memo = new Map<number, ReturnType<typeof movement>>();
  const moved = (year: number) => {
    if (!memo.has(year)) memo.set(year, movement(input.rows, year, input.startMonth, accountFund));
    return memo.get(year)!;
  };
  const closeOf = (fundId: string, year: number, opening: number) => {
    const m = moved(year).per.get(fundId);
    return opening + (m ? m.collected.cents + m.otherIncome.cents + m.spent.cents + m.moved.cents + (m.loan?.cents ?? 0) : 0);
  };
  const openingOf = (fundId: string, year: number, depth = 0): { cents: number; from: OpeningFrom } => {
    const t = typed.get(year);
    if (t && t[fundId] != null) return { cents: t[fundId]!, from: "typed" };
    if (t) return { cents: 0, from: "typed" };
    if (depth < 50 && typed.has(year - 1)) {
      const before = openingOf(fundId, year - 1, depth + 1);
      return { cents: closeOf(fundId, year - 1, before.cents), from: "carried" };
    }
    return { cents: 0, from: "none" };
  };

  const operatingAccounts = input.accounts.filter((a) => (a.fundId ?? operatingFundId) === operatingFundId).map((a) => a.id);
  const now = moved(input.year);
  const funds = input.funds.map((f): FundFigure => {
    const opening = openingOf(f.id, input.year);
    const m = now.per.get(f.id) ?? { collected: figure(), otherIncome: figure(), spent: figure(), moved: figure() };
    const shouldHoldCents = closeOf(f.id, input.year, opening.cents);
    const accountIds = input.accounts.filter((a) => (a.fundId ?? operatingFundId) === f.id).map((a) => a.id);
    const closings = accountIds.map((id) => input.accountClosing.get(id) ?? null);
    const heldCents = accountIds.length && closings.every((c) => c != null) ? closings.reduce((s: number, c) => s + c!, 0) : null;
    return {
      fundId: f.id,
      name: f.name,
      kind: f.kind,
      openingCents: opening.cents,
      openingFrom: opening.from,
      ...m,
      shouldHoldCents,
      accountIds,
      heldCents,
      heldBy: accountIds.length ? [] : operatingAccounts,
      elsewhereCents: f.id === operatingFundId ? 0 : shouldHoldCents - (heldCents ?? 0),
    };
  });
  return { year: input.year, funds, notSplit: now.notSplit, operatingFundId };
}

// ── Money through another fund's account ─────────────────────────────────────

/** Transfers move money between the community's own accounts; the others count for no fund. */
const NOT_MARKED = new Set(["transfer", "paid_ahead", "not_ours", "unexplained"]);

/**
 * Whether a labelled line's money moved through an account of another fund.
 * `accountFundId` is the row's account's fund, else Operating. A line with no
 * fund counts for its account's fund, so it is never marked. A loan draw or
 * principal payment is in the loan's fund, as the fund figures count it: its
 * line carries that fund, and one with none is Operating's (`operatingFundId`).
 * Derived on read; nothing is stored.
 */
export function throughOtherFund(line: { kind: string; fundId: string | null; confirmed: boolean }, accountFundId: string | null, operatingFundId: string | null = null): boolean {
  const fundId = line.fundId ?? (LOAN_KINDS.has(line.kind) ? operatingFundId : null);
  return line.confirmed && !NOT_MARKED.has(line.kind) && !!fundId && !!accountFundId && fundId !== accountFundId;
}

/** "Paid from Checking ••1234" or "Received in Checking ••1234", by the line's sign. */
export const throughAccountText = (cents: number, accountLabel: string): string => `${cents < 0 ? "Paid from" : "Received in"} ${accountLabel}`;

// ── The year as ledger entries, for the finance dashboard (§7.5) ────────────

const ENTRY_CATEGORY: Record<string, string> = { bank_fee: "bank_fees", owner_refund: "owner_refund" };

/**
 * Confirmed lines of `year` as `LedgerEntry`s (dollars, positive, with a
 * direction): income by its group key, owner payments dated by the month they
 * were for, everything else by the row's date. Paid ahead, transfers and Not
 * ours are left out; Not explained yet and unlabelled money are one "Not yet
 * labelled" entry per direction.
 *
 * `datedBy: "bank"` is what Finances reads (docs/spec-finance-year-parts.md
 * §2.2): every line on its bank row's day, whatever months it was for, so a
 * row is in one month only. Paid ahead then counts when it arrives, and "Not
 * yet labelled" is one entry per direction and month. With `detail` each entry
 * names its bank row and who was paid, and money not labelled is one per row.
 */
export function pastYearFigures(input: { year: number; startMonth: number; rows: readonly PastBankRow[]; operatingFundId?: string | null; datedBy?: "month_for" | "bank"; detail?: boolean }): LedgerEntry[] {
  if (input.datedBy === "bank") return figuresByBankDate(input);
  const out: LedgerEntry[] = [];
  const open = { in: 0, out: 0 };
  const lastDay = { in: "", out: "" };
  const push = (date: string, cents: number, category: string, fund: string | null) => {
    if (!cents) return;
    out.push({ date, direction: cents > 0 ? "in" : "out", amount: Math.abs(cents) / 100, category, fund: fund ?? input.operatingFundId ?? null });
  };
  for (const r of input.rows) {
    const inYear = fiscalYearOf(r.date, input.startMonth) === input.year;
    for (const l of r.lines) {
      if (!l.confirmed || ["paid_ahead", "transfer", "not_ours", "unexplained"].includes(l.kind) || LOAN_KINDS.has(l.kind)) continue;
      if (l.kind === "owner_payment") {
        const group = pastIncomeGroupOf(l.category ?? "dues");
        if (l.forMonths?.length) {
          for (const m of l.forMonths) if (monthYear(m.month, input.startMonth) === input.year) push(`${m.month}-01`, m.cents, group, l.fundId);
        } else if (inYear) push(r.date, l.cents, group, l.fundId);
        continue;
      }
      if (!inYear) continue;
      const category = l.cents > 0 ? pastIncomeGroupOf(l.category ?? l.kind) : (l.category ?? ENTRY_CATEGORY[l.kind] ?? "other");
      push(r.date, l.cents, category, l.fundId);
    }
    if (inYear) {
      // `unlabelledCents` leaves an `unexplained` line uncovered, so it is counted here.
      const left = unlabelledCents(r);
      const side = r.cents >= 0 ? "in" : "out";
      open[side] += Math.abs(left);
      if (left && r.date > lastDay[side]) lastDay[side] = r.date;
    }
  }
  for (const side of ["in", "out"] as const) {
    if (open[side]) out.push({ date: lastDay[side], direction: side, amount: open[side] / 100, category: "not_labelled", label: "Not yet labelled", fund: null });
  }
  return out;
}

/** The year's entries, each on the day its bank row has. */
function figuresByBankDate(input: { year: number; startMonth: number; rows: readonly PastBankRow[]; operatingFundId?: string | null; detail?: boolean }): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  const open = new Map<string, { date: string; cents: number }>();
  for (const r of input.rows) {
    if (fiscalYearOf(r.date, input.startMonth) !== input.year) continue;
    for (const l of r.lines) {
      if (!l.cents || !l.confirmed || ["transfer", "not_ours", "unexplained"].includes(l.kind) || LOAN_KINDS.has(l.kind)) continue;
      const category =
        l.kind === "paid_ahead" ? "paid_ahead"
        : l.kind === "owner_payment" ? pastIncomeGroupOf(l.category ?? "dues")
        : l.cents > 0 ? pastIncomeGroupOf(l.category ?? l.kind)
        : (l.category ?? ENTRY_CATEGORY[l.kind] ?? "other");
      out.push({ date: r.date, direction: l.cents > 0 ? "in" : "out", amount: Math.abs(l.cents) / 100, category, fund: l.fundId ?? input.operatingFundId ?? null,
        // The months are said beside it, never counted (covered-months.ts).
        ...(l.kind === "expense" && l.cents < 0 && l.forMonths?.length ? { covers: { months: l.forMonths.map((m) => ({ month: m.month, cents: Math.abs(m.cents) })), vendor: l.vendor ?? null } } : {}),
        ...(input.detail ? { past: { row: r.id, vendor: l.vendor ?? null } } : {}),
      });
    }
    const left = unlabelledCents(r);
    if (!left) continue;
    if (input.detail) {
      out.push({ date: r.date, direction: left > 0 ? "in" : "out", amount: Math.abs(left) / 100, category: "not_labelled", label: "Not yet labelled", fund: null, past: { row: r.id, vendor: null } });
      continue;
    }
    const key = `${left > 0 ? "in" : "out"}:${r.date.slice(0, 7)}`;
    const had = open.get(key);
    open.set(key, { date: had && had.date > r.date ? had.date : r.date, cents: (had?.cents ?? 0) + Math.abs(left) });
  }
  for (const [key, { date, cents }] of open) {
    out.push({ date, direction: key.startsWith("in") ? "in" : "out", amount: cents / 100, category: "not_labelled", label: "Not yet labelled", fund: null });
  }
  return out;
}
