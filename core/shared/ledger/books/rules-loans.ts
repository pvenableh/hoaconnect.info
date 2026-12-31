/**
 * Posting rules for bank loans: L38 a draw, L39 principal repaid, L40 a fee or
 * interest added to what is owed, and L29 for a loan recorded after the books
 * opened. docs/spec-fund-ledger.md §4. Interest and fees paid from a bank are
 * expenses and post by L18.
 *
 * Pure: plain rows in, draft entries out. Money is whole cents, positive.
 */
import { expenseAccountFor } from "../chart";
import { bankFund, bankLine, crossFund, fundOf, makeEntry, sourceKey, type BankRef, type DraftEntry, type DraftLine, type EntryHead, type LedgerContext } from "./draft";
import { assertValidEntry } from "./validate";

export interface LoanEvent {
  /** The `hoa_loan_entries` row. */
  id: string;
  date: string;
  loan: string;
  /** The loan's fund. */
  fund: string | null;
}

function loanEntry(rule: "L38" | "L39" | "L40", e: LoanEvent, lines: DraftLine[]): DraftEntry {
  const collection = "hoa_loan_entries";
  return assertValidEntry(makeEntry({ rule, source_collection: collection, source_id: e.id, source_key: sourceKey(rule, collection, e.id), entry_date: e.date }, lines));
}

/** `cents` is signed as the line: a credit (more owed) is negative. */
export const loanLine = (loan: string, fund: string, cents: number): DraftLine => ({ account: "2300", fund, amount_cents: cents, loan });

function throughBank(e: LoanEvent, bank: BankRef, bankCents: number, ctx: LedgerContext): DraftLine[] {
  const fund = fundOf(e.fund, ctx);
  return [bankLine(bank, bankCents, ctx), loanLine(e.loan, fund, -bankCents), ...crossFund(fund, bankFund(bank, ctx), bankCents)];
}

/** L38 — a draw reaches a bank account: Dr `1000`, Cr `2300`; G3 when the account is another fund's. */
export function postL38Draw(e: LoanEvent, bank: BankRef, cents: number, ctx: LedgerContext): DraftEntry {
  return loanEntry("L38", e, throughBank(e, bank, cents, ctx));
}

/** L38 — a draw the lender paid straight to a contractor: Dr the expense's account, Cr `2300`, in place of its L18. */
export function postL38DrawToContractor(e: LoanEvent, expense: { category: string | null; fund: string | null; amount_cents: number }, cents: number, ctx: LedgerContext): DraftEntry {
  const fund = fundOf(e.fund, ctx);
  if (fundOf(expense.fund, ctx) !== fund) throw new Error("the expense the lender paid is in another fund than the loan");
  if (expense.amount_cents !== cents) throw new Error(`the draw is ${cents} and the expense the lender paid is ${expense.amount_cents}`);
  return loanEntry("L38", e, [{ account: expenseAccountFor(expense.category), fund, amount_cents: cents }, loanLine(e.loan, fund, -cents)]);
}

/** L39 — principal repaid: Dr `2300`, Cr `1000`; G3 when the account is another fund's. */
export function postL39Principal(e: LoanEvent, bank: BankRef, cents: number, ctx: LedgerContext): DraftEntry {
  return loanEntry("L39", e, throughBank(e, bank, -cents, ctx));
}

/** L40 — the lender adds interest or a fee to what is owed: Dr `5120` or `5080`, Cr `2300`. */
export function postL40Added(e: LoanEvent, cents: { interest: number; fee: number }, ctx: LedgerContext): DraftEntry {
  const fund = fundOf(e.fund, ctx);
  return loanEntry("L40", e, [
    { account: "5120", fund, amount_cents: cents.interest },
    { account: "5080", fund, amount_cents: cents.fee },
    loanLine(e.loan, fund, -(cents.interest + cents.fee)),
  ]);
}

/**
 * L29 — a loan recorded after the books opened corrects the opening entry: Dr
 * `3000`, Cr `2300` for what was owed at the start. `kind` `opening` and dated
 * the start, so open months read right; a signed-off month moves it by G8.
 */
export function postL29LoanOpening(loan: { id: string; fund: string | null; owed_cents: number }, startDate: string, ctx: LedgerContext): DraftEntry {
  const fund = fundOf(loan.fund, ctx);
  const head: EntryHead = { rule: "L29", kind: "opening", source_collection: "hoa_loans", source_id: loan.id, source_key: sourceKey("L29", "hoa_loans", loan.id), entry_date: startDate };
  return assertValidEntry(makeEntry(head, [{ account: "3000", fund, amount_cents: loan.owed_cents }, loanLine(loan.id, fund, -loan.owed_cents)]));
}
