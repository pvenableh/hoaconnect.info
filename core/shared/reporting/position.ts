/**
 * The four-number line on Finances (docs/plan-bank-learner.md B.3, Q9): cash at
 * the bank, dues owed, bills to pay, and what that leaves. No new arithmetic:
 * each number is its owner's answer (docs/spec-one-set-of-books.md), and only
 * the last is a sum of the other three. Pure; dollars out.
 *
 * - Cash: the bank accounts' stored current balances summed (`bankCash`, the
 *   Bank accounts screen's own field) when the viewer may see them and the
 *   community has some; else `fundBalances` summed over every fund (what the
 *   Funds page totals), labelled "on the books".
 * - Dues owed: `summariseMoney().outstanding`, gross (spec §Decided), the
 *   figure the Money hub and the aging report show.
 * - Bills to pay: `fundCommitted`, every submitted or approved expense, the
 *   unpaid bills the expenses page lists.
 * - Leaves: cash + dues owed − bills to pay.
 */
import type { LoanMoneyRow } from "../loans/money";
import { cents, fromCents } from "../money/charge-corrections";
import { fundBalances, fundCommitted, type AllocRow, type CoveredFeeRow, type ExpenseRow, type FundRow, type TransferRow } from "../funds/balances";
import { isCountedMoney, summariseMoney, type SummaryCharge } from "../money/summary";

export interface MoneyPosition {
  cash: number;
  /** Where `cash` came from: the bank accounts' balances, or the funds' books. */
  cashSource: "bank" | "books";
  duesOwed: number;
  billsToPay: number;
  leaves: number;
}

export function moneyPosition(input: {
  today: string;
  funds: FundRow[];
  /** Every allocation row, any kind: the Funds page's own read. Uncounted money is dropped here. */
  allocations: Array<AllocRow & { transaction?: unknown }>;
  /** Paid expenses and the unpaid (submitted, approved) bills together; each owner takes its own statuses. */
  expenses: ExpenseRow[];
  transfers: TransferRow[];
  coveredFees: readonly CoveredFeeRow[];
  loans: readonly LoanMoneyRow[];
  charges: readonly SummaryCharge[];
  mode: "test" | "live" | null;
  leads: boolean;
  /** Sum of the connected accounts' stored balances, dollars; null when none or the viewer may not see them. */
  bankCash?: number | null;
}): MoneyPosition {
  const allocations = input.allocations.filter((a) => isCountedMoney(a, input.mode));
  const bookCash = fundBalances({ funds: input.funds, allocations, expenses: input.expenses, transfers: input.transfers, coveredFees: input.coveredFees, loans: input.loans }).reduce((s, b) => s + cents(b.balance), 0);
  const fromBank = input.bankCash != null;
  const cash = fromBank ? cents(input.bankCash!) : bookCash;
  const duesOwed = cents(summariseMoney({ today: input.today, allocations: [], charges: input.charges, funds: input.funds, mode: input.mode, leads: input.leads }).outstanding.amount);
  const billsToPay = [...fundCommitted({ funds: input.funds, expenses: input.expenses }).values()].reduce((s, v) => s + cents(v), 0);
  return { cash: fromCents(cash), cashSource: fromBank ? "bank" : "books", duesOwed: fromCents(duesOwed), billsToPay: fromCents(billsToPay), leaves: fromCents(cash + duesOwed - billsToPay) };
}
