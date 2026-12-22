/**
 * The trial balance by fund (docs/spec-fund-ledger.md §10; package L.3). Pure.
 * Every account's balance in each fund, from the stored lines; a debit is
 * positive. The funds sum to zero each, and so do all of them together.
 */
import { CHART, isAccountCode, accountOf } from "../chart";

export interface TbLine {
  fund: string;
  account: string;
  amount_cents: number;
}

export interface TrialBalance {
  /** fund → account → cents. */
  byFund: Map<string, Map<string, number>>;
  /** fund → sum of all its accounts (0 when it balances). */
  fundTotals: Map<string, number>;
  /** All funds together. */
  total: number;
}

export function trialBalance(lines: readonly TbLine[]): TrialBalance {
  const byFund = new Map<string, Map<string, number>>();
  const fundTotals = new Map<string, number>();
  let total = 0;
  for (const l of lines) {
    const accounts = byFund.get(l.fund) ?? new Map<string, number>();
    accounts.set(l.account, (accounts.get(l.account) ?? 0) + l.amount_cents);
    byFund.set(l.fund, accounts);
    fundTotals.set(l.fund, (fundTotals.get(l.fund) ?? 0) + l.amount_cents);
    total += l.amount_cents;
  }
  return { byFund, fundTotals, total };
}
/** The accounts of a fund, in chart order, zero balances left out: the rows of its trial balance. */
export function trialBalanceRows(tb: TrialBalance, fund: string): Array<{ account: string; name: string; debit_cents: number; credit_cents: number }> {
  const accounts = tb.byFund.get(fund) ?? new Map<string, number>();
  const order = CHART.map((x) => x.code as string);
  return [...accounts]
    .filter(([, c]) => c !== 0)
    .sort((x, y) => order.indexOf(x[0]) - order.indexOf(y[0]))
    .map(([account, c]) => ({ account, name: isAccountCode(account) ? accountOf(account).name : account, debit_cents: c > 0 ? c : 0, credit_cents: c < 0 ? -c : 0 }));
}
