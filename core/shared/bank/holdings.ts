/**
 * What one fund's bank account holds for another (docs/spec-bank-accounts.md
 * §5, Q9 generalized). Pure. Rows come as Directus returns them (dollars, ids
 * or expanded relations); the math is in cents.
 *
 * The holder of a row is the fund of the account it went through: an
 * allocation's landing account, an expense's paying account. An account with
 * a null fund, a hidden account, an unknown account or no account reads as
 * Operating (Phase 1's assumption: everything goes through the operating
 * account).
 *
 * - An allocation of fund F landing in holder H: H holds F's money (H owes F).
 * - A paid expense of F paid from H: H paid on F's behalf (H owes F less).
 * - Loan money of F landing in H: H holds F's money. Principal paid from H: H
 *   paid on F's behalf. Spending the lender paid went through no holder.
 * - A done fund move changes nothing: the money and its cash went together.
 * - A done bank move from A to B is a settlement, as `dueToFunds` reads it:
 *   the holder of the sending side pays the holder of the receiving side.
 *   Each side's holder is the fund of its account when the transfer names
 *   one, else the transfer's own fund on that side. A transfer between two
 *   holders that have no account (neither Operating nor a mapped account) is
 *   off the books here and ignored, as `dueToFunds` ignores Reserve to Pool.
 *
 * Opening dates: an entry between two funds is cut when it is dated before
 * the opening date of either fund other than Operating (as `dueToFunds` cuts
 * it; Operating's own opening date cuts nothing).
 *
 * Invariant: with no account mapped to a fund other than Operating, the
 * answer equals the Phase 1 `dueToFunds` for the same rows, in the same order.
 */
import { cents } from "../money/charge-corrections";
import type { LoanMoneyRow } from "../loans/money";
import type { AllocRow, ExpenseRow, FundRow, TransferRow } from "../funds/balances";
import { isBankMove } from "../funds/bank-move";

type Ref = string | { id: string } | null | undefined;
const refId = (r: Ref): string | null => (r == null ? null : typeof r === "string" ? r : (r.id ?? null));
const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);

export interface HoldingAccount {
  id: string;
  /** The fund the account holds; null reads as Operating. */
  fund: Ref;
  /** `hidden` and `statements` (kept from uploaded statements) accounts are left out of the holdings: their rows read as Operating. */
  status?: "active" | "hidden" | "disconnected" | "statements" | string | null;
}

export interface DueBetween {
  /** Holds money that belongs to `to`. */
  from: string;
  to: string;
  amountCents: number;
}

export function dueBetweenFunds(input: {
  operatingFundId: string;
  accounts?: readonly HoldingAccount[];
  allocations: ReadonlyArray<AllocRow & { account?: Ref }>;
  /** Paid expenses; others are skipped. */
  expenses?: ReadonlyArray<ExpenseRow & { account?: Ref }>;
  /** Bank loan money (`loanMoneyRows`). */
  loans: readonly LoanMoneyRow[];
  transfers: ReadonlyArray<TransferRow & { from_account?: Ref; to_account?: Ref }>;
  /** The funds, for their opening-balance dates. Omitted: nothing is cut. */
  funds?: readonly Pick<FundRow, "id" | "opening_balance_date">[];
}): DueBetween[] {
  const op = input.operatingFundId;
  const accounts = new Map<string, string>();
  // Holders with a real place: Operating (the Q9 account) and every mapped account's fund.
  const tracked = new Set<string>([op]);
  for (const a of input.accounts ?? []) {
    if (a.status === "hidden" || a.status === "statements") continue;
    const fund = refId(a.fund) ?? op;
    accounts.set(a.id, fund);
    tracked.add(fund);
  }
  const holderOf = (account: Ref): string | null => {
    const id = refId(account);
    return id == null ? null : (accounts.get(id) ?? null);
  };

  const opens = new Map((input.funds ?? []).map((f) => [f.id, day(f.opening_balance_date)]));
  const since = (fund: string, date: string | null | undefined) => {
    if (fund === op) return true;
    const from = opens.get(fund);
    const d = day(date);
    return !from || !d || d >= from;
  };

  // Net owed per unordered pair, keyed "a\u0000b" with a < b: positive means a owes b.
  // Pairs keep the order they were first touched in, as dueToFunds keeps its funds.
  const owed = new Map<string, number>();
  const pairs = new Map<string, [string, string]>();
  /** `holder` owes `fund` c more (negative: less). */
  const add = (holder: string, fund: string, c: number, date?: string | null) => {
    if (holder === fund) return;
    if (!since(holder, date) || !since(fund, date)) return;
    const [a, b] = holder < fund ? [holder, fund] : [fund, holder];
    const key = `${a}\u0000${b}`;
    if (!pairs.has(key)) pairs.set(key, [a, b]);
    owed.set(key, (owed.get(key) ?? 0) + (holder === a ? c : -c));
  };

  for (const a of input.allocations) {
    const fund = refId(a.fund) ?? op;
    add(holderOf(a.account) ?? op, fund, cents(a.amount), a.date);
  }
  const lenderPaid = new Set(input.loans.flatMap((l) => l.lenderPaid ?? []));
  const paidWithLoan = new Map(input.loans.flatMap((l) => (l.paidWith ?? []).map((id) => [id, l.account ?? null] as const)));
  for (const l of input.loans) {
    if (!l.lenderPaid?.length) add(holderOf(l.account) ?? op, l.fund ?? op, cents(l.amount), l.date);
  }
  for (const e of input.expenses ?? []) {
    if (e.status !== "paid" || (e.id && lenderPaid.has(e.id))) continue;
    const fund = refId(e.fund) ?? op;
    add(holderOf(e.account ?? paidWithLoan.get(e.id ?? "")) ?? op, fund, -cents(e.amount), e.paid_date ?? e.expense_date);
  }
  for (const t of input.transfers) {
    if (t.status !== "done" || !isBankMove(t)) continue;
    const from = holderOf(t.from_account) ?? refId(t.from_fund) ?? op;
    const to = holderOf(t.to_account) ?? refId(t.to_fund) ?? op;
    if (!tracked.has(from) && !tracked.has(to)) continue;
    // The sender pays the receiver: what the sender owes it falls.
    add(from, to, -cents(t.amount), t.date);
  }

  const out: DueBetween[] = [];
  for (const [key, c] of owed) {
    const [a, b] = pairs.get(key)!;
    if (c > 0) out.push({ from: a, to: b, amountCents: c });
    else if (c < 0) out.push({ from: b, to: a, amountCents: -c });
  }
  return out;
}
