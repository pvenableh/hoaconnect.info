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
    // A bank that belongs to another fund carries the money as G3 says: the giver's money leaves from, and the
    // receiver's arrives in, a bank of any fund (plan call 18).
    lines.push(
      bankLine(t.from_bank, -cents, ctx),
      ...crossFund(giver, bankFund(t.from_bank, ctx), -cents),
      bankLine(t.to_bank, cents, ctx),
      ...crossFund(receiver, bankFund(t.to_bank, ctx), cents),
    );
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
  // The owning fund's money leaves one bank and arrives in another; each bank that is not the owner's own carries it as G3 says.
  const lines: DraftLine[] = [
    bankLine(t.from_bank, -cents, ctx),
    ...crossFund(owner, left, -cents),
    bankLine(t.to_bank, cents, ctx),
    ...crossFund(owner, reached, cents),
  ];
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
    // A bank of some other fund carries the money as G3 says (plan call 18).
    lines.push(
      bankLine(t.lender_bank, -cents, ctx),
      ...crossFund(lender, bankFund(t.lender_bank, ctx), -cents),
      bankLine(t.borrower_bank, cents, ctx),
      ...crossFund(borrower, bankFund(t.borrower_bank, ctx), cents),
    );
  }
  return transferEntry("L22", t, lines);
}

/**
 * L30 — a special assessment fund closes with money left (s. 718.116(10)),
 * surplus returned in cash: Dr `3200` in the fund, Cr `1000` the bank it is
 * paid from; G3 when the money sits in another fund's bank.
 *
 * Surplus credited to owners is `postL30CreditToOwners`.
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

/**
 * L30 — a special assessment fund closes and its surplus is credited to owners for future assessments: Dr `3200`
 * in the closing fund F, Cr `2100` per owner in Operating (credit held is Operating's, G1; L9 spends it there).
 * The cash stays where it is, so the claim moves between F and Operating (plan call 19, resolving the spec gap):
 * cash in Operating's bank, F Cr `1200` / Operating Dr `2200` (F's claim on Operating becomes the owners' credit);
 * cash in F's own bank, F Cr `2200` / Operating Dr `1200` (F now holds Operating's money).
 * Cash in a third fund's bank is not written.
 */
export function postL30CreditToOwners(
  closeOut: { fund: string; date: string },
  bank: BankRef,
  credits: ReadonlyArray<{ member: string; amount_cents: number }>,
  ctx: LedgerContext,
): DraftEntry {
  const fund = closeOut.fund;
  const op = ctx.operatingFund;
  const home = bankFund(bank, ctx);
  const total = credits.reduce((s, c) => s + c.amount_cents, 0);
  const lines: DraftLine[] = [{ account: "3200", fund, amount_cents: total }];
  for (const c of credits) lines.push({ account: "2100", fund: op, amount_cents: -c.amount_cents, member: c.member });
  if (fund !== op) {
    if (home === op) lines.push(...crossFund(fund, op, -total));
    else if (home === fund) lines.push({ account: "2200", fund, amount_cents: -total, counter_fund: op }, { account: "1200", fund: op, amount_cents: total, counter_fund: fund });
    else throw new Error("L30: surplus credited to owners from a third fund's bank is not written");
  } else if (home !== op) throw new Error("L30: surplus credited to owners from a third fund's bank is not written");
  return assertValidEntry(
    makeEntry(
      {
        rule: "L30",
        source_collection: "finance_funds",
        source_id: fund,
        source_key: sourceKey("L30", "finance_funds", fund, "close_out_credit"),
        entry_date: closeOut.date,
      },
      lines,
    ),
  );
}
