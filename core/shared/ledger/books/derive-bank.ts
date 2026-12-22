/**
 * Group B of the derivation: money recorded from a bank row (L24 interest, L25 other money in, L26 money
 * out, L19 vendor refund), loans between funds (L22) and special-assessment close-outs (L30).
 * docs/spec-fund-ledger.md §4, §5. Pure: reads `base` and its own rows.
 *
 * A bank row posts only through what it is recorded as (spec §5). Its record is its `bank_row_lines`
 * (kind `bank_interest`, `other_income`, `bank_fee`, `expense`). Rows that post nothing here: matched to a
 * deposit, payout or transfer (their own rule posts), ignored, removed by the bank, pending, an uploaded
 * statement row (past books, outside the ledger), and a row matched to an expense (that expense posts as L18).
 *
 * Loans (L22) come from `base.input.transfers`: a done transfer with `is_loan`, or with `repays` (a repayment,
 * borrower to lender). The core pass must leave both to this group (see the report to the caller).
 */
import { bankFund, type BankRef } from "./draft";
import { toCents, type DeriveBase } from "./derive";
import { postL19VendorRefund, postL24Interest, postL25OtherIncome, postL26BankSpending, type BankRowPart } from "./rules-spending";
import { postL22Loan, postL30CloseOutCash } from "./rules-funds";

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
const day = (v: string | null | undefined): string | null => (v ? String(v).slice(0, 10) : null);

/** A `bank_transactions` row (money in dollars, positive is money in). */
export interface SrcBankRow {
  id: string;
  account?: Ref;
  date?: string | null;
  amount?: unknown;
  match_kind?: string | null;
  removed_at?: string | null;
  pending?: boolean | null;
  /** `plaid` (the feed) or `upload` (a statement: past books, no ledger). */
  source?: string | null;
  /** The expense a row is matched to. */
  expense?: Ref;
}

/** A `bank_row_lines` row: one part of what a bank row is. Signed as the row, in dollars. */
export interface SrcBankLine {
  id: string;
  row: Ref;
  amount?: unknown;
  kind?: string | null;
  fund?: Ref;
  category?: string | null;
  position?: number | null;
  /** A suggestion nobody has confirmed (`suggested_from` set, `confirmed_at` empty) counts for nothing. */
  suggested_from?: string | null;
  confirmed_at?: string | null;
}

/** A `finance_funds` row that has a `close_out` record. */
export interface SrcClosedOutFund {
  id: string;
  close_out?: { kind?: string | null; cents?: unknown; decided_on?: string | null } | null;
}

export interface BankRows {
  /** bank_transactions: feed rows, not removed, not pending, match_kind none or expense. */
  rows?: readonly SrcBankRow[];
  /** bank_row_lines of those rows. */
  lines?: readonly SrcBankLine[];
  /** finance_funds with a close_out record. */
  closedOutFunds?: readonly SrcClosedOutFund[];
}

const MY_KINDS = new Set(["bank_interest", "other_income", "bank_fee", "expense"]);

export function deriveBank(base: DeriveBase, rows: BankRows): void {
  deriveBankRows(base, rows);
  deriveLoans(base);
  deriveCloseOuts(base, rows.closedOutFunds ?? []);
}

// ── L24 / L25 / L26 / L19 ──────────────────────────────────────────────────

function deriveBankRows(base: DeriveBase, rows: BankRows): void {
  const { ctx, guarded, skip } = base;
  const linesByRow = new Map<string, SrcBankLine[]>();
  for (const l of rows.lines ?? []) {
    if (l.suggested_from && !l.confirmed_at) continue; // a suggestion is not a record
    const r = idOf(l.row);
    if (r) linesByRow.set(r, [...(linesByRow.get(r) ?? []), l]);
  }
  const expenseById = new Map(base.input.expenses.map((e) => [e.id, e]));

  for (const row of rows.rows ?? []) {
    if (row.removed_at || row.pending || (row.source ?? "plaid") !== "plaid") continue;
    const kind = row.match_kind ?? "none";
    const date = day(row.date);
    if (!date) continue;
    const total = toCents(row.amount);
    const source = `bank_transactions/${row.id}`;

    // L19: money back from a vendor, recorded against the paid expense it refunds.
    if (kind === "expense") {
      const exp = expenseById.get(idOf(row.expense) ?? "");
      if (total > 0 && exp?.status === "paid") {
        guarded("L19", source, () => {
          const bank = base.bankRef(idOf(row.account));
          if (!bank) throw new Error("the bank account of this row is not known");
          return postL19VendorRefund({ id: row.id, date }, { category: exp.category ?? null, fund: idOf(exp.fund) }, bank, total, ctx);
        });
      }
      continue; // an outflow matched to an expense posts as that expense (L18)
    }
    if (kind !== "none") continue; // deposit, payout, transfer: their own rule; ignored: nothing

    const lines = (linesByRow.get(row.id) ?? []).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    if (!lines.some((l) => MY_KINDS.has(l.kind ?? ""))) continue;
    if (lines.reduce((s, l) => s + toCents(l.amount), 0) !== total) {
      skip("bank row recorded in parts that do not add up to the row");
      continue;
    }

    const interest: SrcBankLine[] = [];
    const income: SrcBankLine[] = [];
    const spending: SrcBankLine[] = [];
    for (const l of lines) {
      if (l.kind === "bank_interest") interest.push(l);
      else if (l.kind === "other_income") income.push(l);
      else if (l.kind === "bank_fee" || l.kind === "expense") spending.push(l);
    }
    const bankOf = (): BankRef => {
      const bank = base.bankRef(idOf(row.account));
      if (!bank) throw new Error("the bank account of this row is not known");
      return bank;
    };
    /** Cents of each line, in the direction its rule expects (money in positive, money out positive). */
    const parts = (ls: SrcBankLine[], dir: 1 | -1, needFund: boolean, home: () => string): BankRowPart[] =>
      ls.map((l) => {
        const cents = dir * toCents(l.amount);
        if (cents <= 0) throw new Error(`a ${l.kind} line has the wrong sign for the row`);
        const fund = idOf(l.fund) ?? (needFund ? null : home());
        if (!fund) throw new Error(`a ${l.kind} line has no fund`);
        return { fund, amount_cents: cents, category: l.kind === "bank_fee" ? (l.category ?? "bank_fees") : (l.category ?? null) };
      });

    if (interest.length) {
      guarded("L24", source, () => {
        const bank = bankOf();
        const cents = parts(interest, 1, false, () => bankFund(bank, ctx)).reduce((s, p) => s + p.amount_cents, 0);
        return postL24Interest({ id: row.id, date }, bank, cents, ctx);
      });
    }
    if (income.length) {
      guarded("L25", source, () => {
        const bank = bankOf();
        return postL25OtherIncome({ id: row.id, date }, bank, parts(income, 1, true, () => bankFund(bank, ctx)), ctx);
      });
    }
    if (spending.length) {
      guarded("L26", source, () => {
        const bank = bankOf();
        // A bank fee with no fund is the account's; an expense line must name its fund.
        const ps = spending.map((l) => parts([l], -1, l.kind === "expense", () => bankFund(bank, ctx))[0]!);
        return postL26BankSpending({ id: row.id, date }, bank, ps, ctx);
      });
    }
  }
}

// ── L22 ────────────────────────────────────────────────────────────────────

function deriveLoans(base: DeriveBase): void {
  const { ctx, guarded } = base;
  for (const t of base.input.transfers) {
    const repays = idOf((t as { repays?: Ref }).repays);
    if ((!t.is_loan && !repays) || t.status !== "done" || !t.date) continue;
    if (t.kind === "bank_move") continue; // never a loan (the Transfers screen ignores it too)
    const from = base.bankRef(idOf(t.from_account));
    const to = base.bankRef(idOf(t.to_account));
    const moved = !!(from && to); // as L20: both accounts named, so the money moved
    guarded("L22", `fund_transfers/${t.id}`, () => {
      const isRepayment = !!repays;
      // A loan runs from_fund to to_fund; its repayment (`repays`) runs borrower to lender.
      const lenderIsFrom = !isRepayment;
      return postL22Loan(
        {
          id: t.id,
          done_on: day(t.date)!,
          lender: idOf(lenderIsFrom ? t.from_fund : t.to_fund),
          borrower: idOf(lenderIsFrom ? t.to_fund : t.from_fund),
          amount_cents: toCents(t.amount),
          is_repayment: isRepayment,
          money_in_borrowers_bank: !moved,
          lender_bank: lenderIsFrom ? from : to,
          borrower_bank: lenderIsFrom ? to : from,
        },
        ctx,
      );
    });
  }
}

// ── L30 ────────────────────────────────────────────────────────────────────

function deriveCloseOuts(base: DeriveBase, funds: readonly SrcClosedOutFund[]): void {
  const { ctx, guarded } = base;
  for (const f of funds) {
    const c = f.close_out;
    const on = day(c?.decided_on);
    const cents = Math.round(Number(c?.cents ?? 0));
    if (!c || !on || cents <= 0) continue;
    guarded("L30", `finance_funds/${f.id}`, () => {
      if (c.kind === "return") {
        const bank = base.ownBank(f.id);
        if (!bank) throw new Error("no bank account to return the surplus from");
        return postL30CloseOutCash({ fund: f.id, date: on }, bank, cents, ctx);
      }
      if (c.kind === "credit") {
        // The record holds the total only, not each owner's share, and no owner is named anywhere else.
        throw new Error("the close-out record does not say how the surplus is shared among owners");
      }
      throw new Error(`unknown close-out kind: ${String(c.kind)}`);
    });
  }
}
