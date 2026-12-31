/**
 * What the Transfers screen shows (docs/plan-payment-options.md §3.4;
 * docs/spec-payment-options.md §2.6). Pure. Rows come as Directus returns
 * them (dollars, ids or expanded relations); the math is in cents.
 *
 * - Money in the wrong account: one line per holder and owner, from
 *   `dueBetweenFunds` (a done bank move settles a line). Each line says how
 *   much a bank move still proposed or approved, holder to owner, already
 *   covers, so the screen does not offer it twice.
 * - Loans between funds: a done fund move with `is_loan`. A done fund move
 *   whose `repays` names it, borrower to lender, pays it back. Repaid is
 *   capped at the loan; what is paid past it is `excessCents`. A repayment
 *   that names an unknown, unfinished or non-loan transfer, goes the wrong
 *   way or is a bank move pays nothing and is listed in `strayRepayments`.
 */
import { cents } from "../money/charge-corrections";
import type { LoanMoneyRow } from "../loans/money";
import { dueBetweenFunds, type HoldingAccount } from "../bank/holdings";
import type { AllocRow, ExpenseRow, FundRow, TransferRow } from "./balances";
import { isBankMove } from "./bank-move";

type Ref = string | { id: string } | null | undefined;
const refId = (r: Ref): string | null => (r == null ? null : typeof r === "string" ? r : (r.id ?? null));
const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);
const PENDING = new Set(["proposed", "approved"]);

export type BetweenTransferRow = TransferRow & {
  id?: string | null;
  from_account?: Ref;
  to_account?: Ref;
  is_loan?: boolean | null;
  repay_by?: string | null;
  repays?: Ref;
};

export interface WrongAccountLine {
  /** The fund whose account holds the money. */
  holder: string;
  /** The fund the money belongs to. */
  owner: string;
  amountCents: number;
  /** Covered by bank moves proposed or approved, holder to owner; at most `amountCents`. */
  coveredCents: number;
  uncoveredCents: number;
}

export interface WrongAccounts {
  lines: WrongAccountLine[];
  /** Per fund: positive, other accounts hold its money; negative, its account holds others'. Sums to zero. */
  net: Map<string, number>;
}

export function wrongAccountLines(input: {
  operatingFundId: string;
  accounts?: readonly HoldingAccount[];
  allocations: ReadonlyArray<AllocRow & { account?: Ref }>;
  expenses?: ReadonlyArray<ExpenseRow & { account?: Ref }>;
  loans: readonly LoanMoneyRow[];
  transfers: readonly BetweenTransferRow[];
  funds?: readonly Pick<FundRow, "id" | "opening_balance_date">[];
}): WrongAccounts {
  const due = dueBetweenFunds(input);
  // Pending bank moves read as if done: each settles "to owes from" in the answer.
  const pending = dueBetweenFunds({
    operatingFundId: input.operatingFundId,
    accounts: input.accounts,
    allocations: [],
    loans: [],
    transfers: input.transfers
      .filter((t) => PENDING.has(String(t.status)) && isBankMove(t))
      .map((t) => ({ ...t, status: "done", date: null })),
  });
  const sent = new Map(pending.map((p) => [`${p.to}\u0000${p.from}`, p.amountCents]));

  const net = new Map<string, number>();
  const lines = due.map(({ from: holder, to: owner, amountCents }) => {
    net.set(holder, (net.get(holder) ?? 0) - amountCents);
    net.set(owner, (net.get(owner) ?? 0) + amountCents);
    const coveredCents = Math.min(amountCents, sent.get(`${holder}\u0000${owner}`) ?? 0);
    return { holder, owner, amountCents, coveredCents, uncoveredCents: amountCents - coveredCents };
  });
  return { lines, net };
}

/** The transfer a line proposes: the holder's money for the owner, moved to the owner's bank. Null when covered. */
export function proposalFor(line: WrongAccountLine): { kind: "bank_move"; from_fund: string; to_fund: string; amount: number } | null {
  if (line.uncoveredCents <= 0) return null;
  return { kind: "bank_move", from_fund: line.holder, to_fund: line.owner, amount: line.uncoveredCents / 100 };
}

export interface FundLoan {
  id: string;
  /** The fund that lent (the loan's from_fund). */
  lender: string;
  borrower: string;
  amountCents: number;
  date: string | null;
  repayBy: string | null;
  repaidCents: number;
  /** Repaid past the loan; not counted in `repaidCents`. */
  excessCents: number;
  outstandingCents: number;
  /** Repayments proposed or approved, not yet done. */
  pendingCents: number;
  overdue: boolean;
}

export interface FundLoans {
  loans: FundLoan[];
  /** Outstanding loans netted per pair: `from` owes `to`. */
  owed: Array<{ from: string; to: string; amountCents: number }>;
  /** Ids of transfers whose `repays` pays nothing (see the module note). */
  strayRepayments: string[];
}

/** `today` is a YYYY-MM-DD date; a loan is overdue when something is outstanding after its repay-by date. */
export function fundLoans(transfers: readonly BetweenTransferRow[], today: string): FundLoans {
  const loans = new Map<string, FundLoan>();
  for (const t of transfers) {
    if (!t.id || !t.is_loan || t.status !== "done" || isBankMove(t)) continue;
    const lender = refId(t.from_fund);
    const borrower = refId(t.to_fund);
    if (!lender || !borrower) continue;
    const amountCents = cents(t.amount);
    loans.set(t.id, {
      id: t.id, lender, borrower, amountCents, date: day(t.date), repayBy: day(t.repay_by),
      repaidCents: 0, excessCents: 0, outstandingCents: amountCents, pendingCents: 0, overdue: false,
    });
  }

  const strayRepayments: string[] = [];
  for (const t of transfers) {
    const target = refId(t.repays);
    if (!target || (t.status !== "done" && !PENDING.has(String(t.status)))) continue;
    const loan = loans.get(target);
    if (!loan || isBankMove(t) || refId(t.from_fund) !== loan.borrower || refId(t.to_fund) !== loan.lender) {
      if (t.id) strayRepayments.push(t.id);
      continue;
    }
    const c = cents(t.amount);
    if (t.status !== "done") loan.pendingCents += c;
    else {
      const paid = Math.min(c, loan.outstandingCents);
      loan.repaidCents += paid;
      loan.excessCents += c - paid;
      loan.outstandingCents -= paid;
    }
  }

  const t0 = day(today);
  const net = new Map<string, number>();
  const pairs = new Map<string, [string, string]>();
  for (const loan of loans.values()) {
    loan.overdue = loan.outstandingCents > 0 && !!loan.repayBy && !!t0 && loan.repayBy < t0;
    if (loan.outstandingCents <= 0) continue;
    const [a, b] = loan.borrower < loan.lender ? [loan.borrower, loan.lender] : [loan.lender, loan.borrower];
    const key = `${a}\u0000${b}`;
    if (!pairs.has(key)) pairs.set(key, [a, b]);
    net.set(key, (net.get(key) ?? 0) + (loan.borrower === a ? loan.outstandingCents : -loan.outstandingCents));
  }
  const owed: FundLoans["owed"] = [];
  for (const [key, c] of net) {
    const [a, b] = pairs.get(key)!;
    if (c > 0) owed.push({ from: a, to: b, amountCents: c });
    else if (c < 0) owed.push({ from: b, to: a, amountCents: -c });
  }
  return { loans: [...loans.values()], owed, strayRepayments };
}
