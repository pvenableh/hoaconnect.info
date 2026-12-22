/**
 * Posting rules for spending and other bank-row money: L18 expense paid, L19
 * expense voided/edited or vendor refund, L24 interest earned, L25 other
 * income, L26 spending from a bank row. docs/spec-fund-ledger.md §4. Package L.1.
 *
 * Pure: plain rows in, draft entries out.
 */
import { expenseAccountFor } from "../chart";
import {
  bankFund,
  bankLine,
  crossFund,
  fundOf,
  makeEntry,
  reverseEntry,
  sourceKey,
  type BankRef,
  type DraftEntry,
  type DraftLine,
  type LedgerContext,
} from "./draft";
import { assertValidEntry } from "./validate";

/** The parts of a `payment_expenses` row L18 reads. Cents. */
export interface PaidExpense {
  id: string;
  paid_date: string;
  /** `payment_expenses.category` key (core/shared/finance/categories.ts). */
  category: string | null;
  fund: string | null;
  amount_cents: number;
}

/**
 * An expense paid from another fund's bank, as L18's worked example writes
 * it: the spending fund F takes a `2200` *Due to H*, the bank's fund H a
 * `1200` *Due from F*.
 *
 * NOTE: this is not G3's literal text ("in F a 1200 Due from H line and in H a
 * 2200 Due to F line"), which L30's example follows for money leaving. The two
 * net the same; L18's own example is followed here. Reported as a spec
 * inconsistency for the parent to settle.
 */
function expenseCrossFund(expenseFund: string, bankFundId: string, cents: number): DraftLine[] {
  if (expenseFund === bankFundId || cents === 0) return [];
  return [
    { account: "2200", fund: expenseFund, amount_cents: -cents, counter_fund: bankFundId },
    { account: "1200", fund: bankFundId, amount_cents: cents, counter_fund: expenseFund },
  ];
}

function expensePaidLines(category: string | null, fund: string, bank: BankRef, cents: number, ctx: LedgerContext): DraftLine[] {
  return [
    { account: expenseAccountFor(category), fund, amount_cents: cents },
    bankLine(bank, -cents, ctx),
    ...expenseCrossFund(fund, bankFund(bank, ctx), cents),
  ];
}

/**
 * L18 — an expense is paid. Dated `paid_date`. Dr the category's 5000-series
 * account in the expense's fund, Cr `1000` the bank it was paid from (the
 * caller resolves `paid_at_bank`, else the fund's own bank, else Operating's);
 * due to / due from when that bank is another fund's (L18's example).
 */
export function postL18ExpensePaid(
  expense: PaidExpense,
  bank: BankRef,
  ctx: LedgerContext,
  opts: { part?: string | number; date?: string } = {},
): DraftEntry {
  return assertValidEntry(
    makeEntry(
      {
        rule: "L18",
        source_collection: "payment_expenses",
        source_id: expense.id,
        source_key: sourceKey("L18", "payment_expenses", expense.id, opts.part),
        entry_date: opts.date ?? expense.paid_date,
      },
      expensePaidLines(expense.category, fundOf(expense.fund, ctx), bank, expense.amount_cents, ctx),
    ),
  );
}

/** L19 — a paid expense is voided or deleted: the reversal of its L18, dated that day. */
export function postL19Void(paidEntry: DraftEntry, date: string, n = 1): DraftEntry {
  return assertValidEntry(reverseEntry(paidEntry, date, n, { rule: "L19" }));
}

/**
 * L19 — a paid expense's amount, category, fund, paid date or bank changes:
 * the reversal and a new L18 dated the edit day. Other edits post nothing.
 */
export function postL19Edit(paidEntry: DraftEntry, edited: PaidExpense, bank: BankRef, editedOn: string, n: number, ctx: LedgerContext): DraftEntry[] {
  const reversal = postL19Void(paidEntry, editedOn, n);
  const fresh = postL18ExpensePaid(edited, bank, ctx, { date: editedOn });
  return [reversal, assertValidEntry({ ...fresh, rule: "L19", source_key: sourceKey("L19", "payment_expenses", edited.id, n) })];
}

/** The source of a bank-row rule: the row the money was recorded from. */
export interface BankRowSource {
  /** Default `bank_transactions`. */
  collection?: string;
  id: string;
  date: string;
}

function rowEntry(rule: "L19" | "L24" | "L25" | "L26", row: BankRowSource, lines: DraftLine[], part?: string): DraftEntry {
  const collection = row.collection ?? "bank_transactions";
  return assertValidEntry(
    makeEntry(
      { rule, source_collection: collection, source_id: row.id, source_key: sourceKey(rule, collection, row.id, part), entry_date: row.date },
      lines,
    ),
  );
}

/**
 * L19 — the vendor pays money back, as a bank row recorded against the
 * expense: Dr `1000` the account it landed in, Cr the same 5000-series account
 * and fund; G3 across funds (money arriving, so the expense's fund takes `1200`).
 */
export function postL19VendorRefund(
  row: BankRowSource,
  expense: Pick<PaidExpense, "category" | "fund">,
  bank: BankRef,
  cents: number,
  ctx: LedgerContext,
): DraftEntry {
  const fund = fundOf(expense.fund, ctx);
  return rowEntry("L19", row, [
    bankLine(bank, cents, ctx),
    { account: expenseAccountFor(expense.category), fund, amount_cents: -cents },
    ...crossFund(fund, bankFund(bank, ctx), cents),
  ]);
}

/** L24 — interest earned on a bank account: Dr `1000`, Cr `4200`, both in the bank's fund. */
export function postL24Interest(row: BankRowSource, bank: BankRef, cents: number, ctx: LedgerContext): DraftEntry {
  return rowEntry("L24", row, [bankLine(bank, cents, ctx), { account: "4200", fund: bankFund(bank, ctx), amount_cents: -cents }]);
}

/** A bank row line with a fund (L25, L26). Cents, positive. */
export interface BankRowPart {
  fund: string | null;
  amount_cents: number;
  /** L26: the expense category key. */
  category?: string | null;
}

/** L25 — other money in from a bank row: per line, Dr `1000`, Cr `4300` in the line's fund; G3. */
export function postL25OtherIncome(row: BankRowSource, bank: BankRef, parts: readonly BankRowPart[], ctx: LedgerContext): DraftEntry {
  const home = bankFund(bank, ctx);
  const lines: DraftLine[] = [];
  for (const p of parts) {
    const fund = fundOf(p.fund, ctx);
    lines.push(bankLine(bank, p.amount_cents, ctx), { account: "4300", fund, amount_cents: -p.amount_cents }, ...crossFund(fund, home, p.amount_cents));
  }
  return rowEntry("L25", row, lines);
}

/**
 * L26 — money out from a bank row split into lines with categories: one
 * L18-shaped line pair per line. (A row recorded as one expense creates a paid
 * `payment_expenses` row and posts as L18 through `postL18ExpensePaid`.)
 */
export function postL26BankSpending(row: BankRowSource, bank: BankRef, parts: readonly BankRowPart[], ctx: LedgerContext): DraftEntry {
  const lines = parts.flatMap((p) => expensePaidLines(p.category ?? null, fundOf(p.fund, ctx), bank, p.amount_cents, ctx));
  return rowEntry("L26", row, lines);
}
