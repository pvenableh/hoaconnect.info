/**
 * Posting rules between funds: L20 fund move, L21 bank move, L22 loan and
 * repayment, L30 special assessment close-out. docs/spec-fund-ledger.md §4.
 * Package L.1.
 *
 * Pure: plain rows in, draft entries out.
 */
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

function transferEntry(rule: "L20" | "L21" | "L22", transfer: { id: string; done_on: string }, lines: DraftLine[]): DraftEntry {
  return assertValidEntry(
    makeEntry(
      {
        rule,
        source_collection: "fund_transfers",
        source_id: transfer.id,
        source_key: sourceKey(rule, "fund_transfers", transfer.id),
        entry_date: transfer.done_on,
      },
      lines,
    ),
  );
}

/** A `fund_transfers` row of kind `fund_move`, done. Cents. */
export interface FundMove {
  id: string;
  done_on: string;
  from_fund: string | null;
  to_fund: string | null;
  amount_cents: number;
  from_bank?: BankRef | null;
  to_bank?: BankRef | null;
  /** True when the transfer names both bank accounts and the money moved between them. */
  money_moved: boolean;
}

/**
 * L20 — money moved from one fund to another. Dated the day it is marked
 * done. Dr `3100` in the giving fund, Cr `3100` in the receiving fund. Money
 * moved between banks: Cr `1000` the giving account, Dr `1000` the receiving
 * account. Not moved: Cr `2200` *Due to receiver* in the giver, Dr `1200`
 * *Due from giver* in the receiver.
 */
export function postL20FundMove(t: FundMove, ctx: LedgerContext): DraftEntry {
  const giver = fundOf(t.from_fund, ctx);
  const receiver = fundOf(t.to_fund, ctx);
  const cents = t.amount_cents;
  const lines: DraftLine[] = [
    { account: "3100", fund: giver, amount_cents: cents },
    { account: "3100", fund: receiver, amount_cents: -cents },
  ];
  if (t.money_moved) {
    if (!t.from_bank || !t.to_bank) throw new Error("L20: money moved between banks needs both bank accounts");
    // SPEC GAP: L20 does not say what posts when a named bank account is not its fund's own (e.g. SA's money kept
    // in OPB moving to RSB). The two bank lines would sit in other funds than the 3100 lines. Refused until the spec says.
    if (bankFund(t.from_bank, ctx) !== giver || bankFund(t.to_bank, ctx) !== receiver)
      throw new Error("SPEC GAP: L20 with a bank account that is not the giving or receiving fund's own");
    lines.push(bankLine(t.from_bank, -cents, ctx), bankLine(t.to_bank, cents, ctx));
  } else {
    lines.push(
      { account: "2200", fund: giver, amount_cents: -cents, counter_fund: receiver },
      { account: "1200", fund: receiver, amount_cents: cents, counter_fund: giver },
    );
  }
  return transferEntry("L20", t, lines);
}

/** L20 — a done transfer that is voided: its reversal (G7). */
export function postL20Void(doneEntry: DraftEntry, voidedOn: string, n = 1): DraftEntry {
  return assertValidEntry(reverseEntry(doneEntry, voidedOn, n, { rule: "L20" }));
}

/** A `fund_transfers` row of kind `bank_move`, done. Cents. */
export interface BankMove {
  id: string;
  done_on: string;
  /** The fund whose money moves. */
  fund: string | null;
  amount_cents: number;
  from_bank: BankRef;
  to_bank: BankRef;
}

/**
 * L21 — a fund's own money changes banks. Cr `1000` the account it left, Dr
 * `1000` the account it reached. When the accounts belong to different funds,
 * the move settles what one owes the other: Dr `2200` in the fund whose bank it
 * left, Cr `1200` in the fund that owns it. No fund balance moves.
 */
export function postL21BankMove(t: BankMove, ctx: LedgerContext): DraftEntry {
  const owner = fundOf(t.fund, ctx);
  const left = bankFund(t.from_bank, ctx);
  const reached = bankFund(t.to_bank, ctx);
  const cents = t.amount_cents;
  const lines: DraftLine[] = [bankLine(t.from_bank, -cents, ctx), bankLine(t.to_bank, cents, ctx)];
  if (left !== reached) {
    // SPEC GAP: L21 writes only the case where the money reaches the owning fund's bank (its example: RS's money
    // leaves OPB for RSB). A fund's money moving out of its own bank into another fund's bank, or between two banks
    // neither of which is the owner's, is not written. Refused until the spec says.
    if (owner !== reached || owner === left) throw new Error("SPEC GAP: L21 bank move that does not reach the owning fund's bank");
    lines.push(
      { account: "2200", fund: left, amount_cents: cents, counter_fund: owner },
      { account: "1200", fund: owner, amount_cents: -cents, counter_fund: left },
    );
  }
  return transferEntry("L21", t, lines);
}

/** A `fund_transfers` row with `is_loan` (or a repayment row with `repays`), done. Cents. */
export interface FundLoan {
  id: string;
  done_on: string;
  lender: string | null;
  borrower: string | null;
  amount_cents: number;
  /** True for a repayment row (`repays` set): the same lines turned round. */
  is_repayment: boolean;
  /** True when the lent money already sits in the borrower's bank: Cr `1200` / Dr `2200` instead of the bank lines. */
  money_in_borrowers_bank: boolean;
  lender_bank?: BankRef | null;
  borrower_bank?: BankRef | null;
}

/**
 * L22 — a loan between funds. Lending fund: Dr `1210` *Loan to borrower*, Cr
 * `1000` its bank (or Cr `1200`). Borrowing fund: Dr `1000` its bank (or Dr
 * `2200`), Cr `2210` *Loan from lender*. Repayment: the same lines turned
 * round. No fund balance moves.
 */
export function postL22Loan(t: FundLoan, ctx: LedgerContext): DraftEntry {
  const lender = fundOf(t.lender, ctx);
  const borrower = fundOf(t.borrower, ctx);
  const sign = t.is_repayment ? -1 : 1;
  const cents = sign * t.amount_cents;
  const lines: DraftLine[] = [
    { account: "1210", fund: lender, amount_cents: cents, counter_fund: borrower },
    { account: "2210", fund: borrower, amount_cents: -cents, counter_fund: lender },
  ];
  if (t.money_in_borrowers_bank) {
    lines.push(
      { account: "1200", fund: lender, amount_cents: -cents, counter_fund: borrower },
      { account: "2200", fund: borrower, amount_cents: cents, counter_fund: lender },
    );
  } else {
    if (!t.lender_bank || !t.borrower_bank) throw new Error("L22: a loan moved between banks needs both bank accounts");
    // "Cr 1000 its bank" / "Dr 1000 its bank": each fund's own bank. Another fund's bank is not written.
    if (bankFund(t.lender_bank, ctx) !== lender || bankFund(t.borrower_bank, ctx) !== borrower)
      throw new Error("SPEC GAP: L22 with a bank account that is not the lender's or borrower's own");
    lines.push(bankLine(t.lender_bank, -cents, ctx), bankLine(t.borrower_bank, cents, ctx));
  }
  return transferEntry("L22", t, lines);
}

/**
 * L30 — a special assessment fund closes with money left (s. 718.116(10)),
 * surplus returned in cash: Dr `3200` in the fund, Cr `1000` the bank it is
 * paid from; G3 when the money sits in another fund's bank.
 *
 * SPEC GAP: "Surplus credited to owners for future assessments: Dr 3200, Cr
 * 2100 per owner (the credit then moves with L9)" is not built. Read with the
 * line "Dr 3200 in the fund", the 2100 lines sit in the closing fund, but L9
 * spends credit as "Dr 2100 (Operating, member)", so the credit would never
 * move; the spec does not say which fund the 2100 lines take or whether G3
 * applies. Surplus moved to another fund is L20 (`postL20FundMove`).
 */
export function postL30CloseOutCash(
  /** The fund being closed (its `finance_funds.close_out` record is the source) and the close-out day. */
  closeOut: { fund: string; date: string },
  bank: BankRef,
  cents: number,
  ctx: LedgerContext,
): DraftEntry {
  const fund = closeOut.fund;
  return assertValidEntry(
    makeEntry(
      {
        rule: "L30",
        source_collection: "finance_funds",
        source_id: fund,
        source_key: sourceKey("L30", "finance_funds", fund, "close_out"),
        entry_date: closeOut.date,
      },
      [{ account: "3200", fund, amount_cents: cents }, bankLine(bank, -cents, ctx), ...crossFund(fund, bankFund(bank, ctx), -cents)],
    ),
  );
}
