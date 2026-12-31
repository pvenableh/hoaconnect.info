/**
 * Fund balances from rows that already exist (docs/spec-funds.md §5). Pure.
 * Fund tagging, not fund accounting: a balance is opening + money in − money
 * out + transfers in − transfers out. Rows come as Directus returns them
 * (money in dollars, ids or expanded relations); the math is in cents.
 *
 * - Money in: every allocation row on the fund (refunds are negative).
 * - Money out: expenses that are `paid` (Q6); committed ones are not cash.
 * - Transfers: `done` only, and never a bank move (`isBankMove`): that money
 *   was already the fund's.
 * - A null fund reads as the org's operating fund.
 * - Rows dated before a fund's `opening_balance_date` are inside the opening
 *   balance and skipped; rows after `asOf` are skipped.
 * - Allocations under a credit memo are not money in (`isCreditMemo`, D-28):
 *   a reader that asks for `transaction.method` gets them left out.
 * - Online payment fees the community covered (`coveredFeeEntries`,
 *   docs/spec-payout-clarity.md §6, D-4) are Operating's money out, dated the
 *   payment's day: Stripe took them before Operating's money was paid out.
 *   Required, so no reader of fund balances can leave them out by accident;
 *   pass `[]` only where there are none. They are derived, never an expense
 *   row, so a typed `bank_fees` expense beside them is a different cost.
 * - Bank loan money (`loanMoneyRows`, docs/plan-loan-tracking.md §5.5): a draw
 *   adds and principal repaid takes away. It is neither money in nor money out.
 *   Required, for the same reason; pass `[]` only where there are none.
 */
import type { LoanMoneyRow } from "../loans/money";
import { cents, fromCents } from "../money/charge-corrections";
import { dueBetweenFunds } from "../bank/holdings";
import { isBankMove } from "./bank-move";

type Ref = string | { id: string } | null | undefined;
const refId = (r: Ref): string | null => (r == null ? null : typeof r === "string" ? r : (r.id ?? null));
const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);

export interface FundRow {
  id: string;
  name?: string | null;
  kind: "operating" | "reserve" | "special_assessment" | "other" | string;
  status?: "active" | "closed" | string | null;
  opening_balance?: unknown;
  opening_balance_date?: string | null;
  target_amount?: unknown;
  date_created?: string | null;
}

export interface AllocRow {
  /** The transaction the row sits under: an id, or `{ id, method }` when the reader asked for its method. */
  transaction?: string | { id?: string | null; method?: string | null; stripe_payment_intent_id?: string | null } | null;
  fund?: Ref;
  member?: Ref;
  payment_request?: Ref;
  kind: "payment" | "credit" | "credit_applied" | "refund" | string;
  amount: unknown;
  date?: string | null;
  /** QuickBooks' payment id on a mirrored row (`isMirroredAllocation`). */
  refund_ref?: unknown;
}

export interface ExpenseRow {
  id?: string;
  fund?: Ref;
  status?: string | null;
  amount: unknown;
  paid_date?: string | null;
  expense_date?: string | null;
}

export interface TransferRow {
  from_fund: Ref;
  to_fund: Ref;
  amount: unknown;
  status?: string | null;
  date?: string | null;
  /** `fund_move` or `bank_move` (`isBankMove`); absent reads as a fund move. */
  kind?: string | null;
}

/**
 * A credit memo is not money in (D-28, spec-payments-desk §6.3; built by 4.11
 * for an old credit brought forward, §21.5, and used by 4.4a for its credits):
 * the cash behind it is already in the books (the opening, or an earlier
 * payment). Collected money, fund income and Reports income leave out every
 * allocation under one. QuickBooks-mirrored credit memos are left out too.
 */
export function isCreditMemo(tx: { method?: string | null } | string | null | undefined): boolean {
  return !!tx && typeof tx === "object" && tx.method === "credit_memo";
}

/** An allocation row under a credit memo (its `transaction` read with `method`). */
export const underCreditMemo = (a: { transaction?: unknown }): boolean => isCreditMemo(a.transaction as never);

/** One fund's balance, in dollars. `progress` is balance ÷ target, 0–1, or null without a target. */
export interface FundBalance {
  fundId: string;
  name: string | null;
  kind: string;
  status: string;
  opening: number;
  moneyIn: number;
  moneyOut: number;
  transfersIn: number;
  transfersOut: number;
  /** Loan money received, less principal repaid. */
  loanMoney: number;
  balance: number;
  target: number | null;
  progress: number | null;
}

/**
 * The operating fund's id: the one fund of kind `operating`. Should a race
 * ever leave two, every caller picks the same one whatever order the rows came
 * in: active first, then the oldest, then the lowest id.
 */
export function operatingFundOf(funds: readonly Pick<FundRow, "id" | "kind" | "status" | "date_created">[]): string | null {
  const ops = funds.filter((f) => f.kind === "operating");
  const rank = (f: (typeof ops)[number]) => ((f.status ?? "active") === "active" ? 0 : 1);
  const sorted = [...ops].sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const ca = a.date_created ?? "";
    const cb = b.date_created ?? "";
    if (ca !== cb) return !ca ? 1 : !cb ? -1 : ca < cb ? -1 : 1;
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
  });
  return sorted[0]?.id ?? null;
}

/** A covered fee as `fundBalances` takes it (a `CoveredFeeEntry` fits): always Operating's. */
export interface CoveredFeeRow {
  date?: string | null;
  amount: unknown;
}

export function fundBalances(input: {
  funds: FundRow[];
  allocations: AllocRow[];
  expenses: ExpenseRow[];
  transfers: TransferRow[];
  /** Online payment fees the community covered (D-4): Operating's money out. */
  coveredFees: readonly CoveredFeeRow[];
  /** Bank loan money (`loanMoneyRows`). */
  loans: readonly LoanMoneyRow[];
  asOf?: string;
}): FundBalance[] {
  const asOf = day(input.asOf ?? null);
  const operating = operatingFundOf(input.funds);
  const byId = new Map(input.funds.map((f) => [f.id, f]));
  const acc = new Map(input.funds.map((f) => [f.id, { in: 0, out: 0, tIn: 0, tOut: 0, loans: 0 }]));

  /** The fund a row lands in, if it counts at all on that date. */
  const counts = (fund: Ref, date: string | null | undefined): string | null => {
    const id = refId(fund) ?? operating;
    if (!id) return null;
    const f = byId.get(id);
    if (!f) return null;
    const d = day(date);
    if (asOf && d && d > asOf) return null;
    const from = day(f.opening_balance_date);
    if (from && d && d < from) return null;
    return id;
  };

  for (const a of input.allocations) {
    if (underCreditMemo(a)) continue;
    const id = counts(a.fund, a.date);
    if (id) acc.get(id)!.in += cents(a.amount);
  }
  for (const e of input.expenses) {
    if (e.status !== "paid") continue;
    const id = counts(e.fund, e.paid_date ?? e.expense_date);
    if (id) acc.get(id)!.out += cents(e.amount);
  }
  for (const c of input.coveredFees ?? []) {
    const id = counts(null, c.date);
    if (id) acc.get(id)!.out += cents(c.amount);
  }
  for (const l of input.loans) {
    const id = counts(l.fund, l.date);
    if (id) acc.get(id)!.loans += cents(l.amount);
  }
  for (const t of input.transfers) {
    if (t.status !== "done" || isBankMove(t)) continue;
    const amount = cents(t.amount);
    const from = counts(t.from_fund, t.date);
    const to = counts(t.to_fund, t.date);
    if (from) acc.get(from)!.tOut += amount;
    if (to) acc.get(to)!.tIn += amount;
  }

  return input.funds.map((f) => {
    const a = acc.get(f.id)!;
    const opening = cents(f.opening_balance);
    const balance = opening + a.in - a.out + a.tIn - a.tOut + a.loans;
    const targetCents = f.target_amount == null || f.target_amount === "" ? null : cents(f.target_amount);
    const target = targetCents != null && targetCents > 0 ? targetCents : null;
    return {
      fundId: f.id,
      name: f.name ?? null,
      kind: f.kind,
      status: f.status ?? "active",
      opening: fromCents(opening),
      moneyIn: fromCents(a.in),
      moneyOut: fromCents(a.out),
      transfersIn: fromCents(a.tIn),
      transfersOut: fromCents(a.tOut),
      loanMoney: fromCents(a.loans),
      balance: fromCents(balance),
      target: target == null ? null : fromCents(target),
      progress: target == null ? null : Math.min(1, Math.max(0, balance / target)),
    };
  });
}

/**
 * Committed spending per fund, in dollars (Q6): expenses `submitted` or
 * `approved`, which are not yet cash and so sit beside the balance, not in it.
 * A null fund reads as Operating. Every fund appears (zero when none).
 */
export function fundCommitted(input: { funds: FundRow[]; expenses: ExpenseRow[] }): Map<string, number> {
  const operating = operatingFundOf(input.funds);
  const acc = new Map(input.funds.map((f) => [f.id, 0]));
  for (const e of input.expenses) {
    if (e.status !== "submitted" && e.status !== "approved") continue;
    const id = refId(e.fund) ?? operating;
    if (id && acc.has(id)) acc.set(id, acc.get(id)! + cents(e.amount));
  }
  return new Map([...acc].map(([id, c]) => [id, fromCents(c)]));
}

/**
 * What the operating account holds for other funds (Q9: every payment lands
 * in the operating account, and Phase 1 has no other account, so every paid
 * expense leaves from it too). Per non-operating fund: money allocated to it,
 * less its paid expenses (the operating account paid them on its behalf),
 * less done bank moves from Operating to it, plus done bank moves from it to
 * Operating (a fund move takes its cash along and changes nothing here). A negative figure means the fund owes Operating instead. Zero
 * pairs are left out. Transfers between two other funds do not touch the
 * operating account and are ignored. Opening balances are not counted: a
 * fund's opening balance is money it already held, wherever it was banked —
 * so, with `funds`, a row dated before that fund's `opening_balance_date` is
 * inside its opening balance and cut, as `entriesSinceFundOpenings` cuts it
 * from the report.
 */
export function dueToFunds(input: {
  allocations: AllocRow[];
  transfers: TransferRow[];
  /** Paid expenses; others are skipped. Omitted means none. */
  expenses?: ExpenseRow[];
  /** Bank loan money (`loanMoneyRows`). */
  loans: readonly LoanMoneyRow[];
  operatingFundId: string;
  /** The funds, for their opening-balance dates. Omitted: nothing is cut. */
  funds?: readonly Pick<FundRow, "id" | "opening_balance_date">[];
}): Array<{ from: string; to: string; amountCents: number }> {
  // Phase 4 generalizes this to mapped bank accounts; with none mapped it is
  // the same answer (core/shared/bank/holdings.ts, its invariant).
  return dueBetweenFunds({ ...input, accounts: [] });
}

/**
 * Each member's credit not yet used, in cents: the rows with no charge
 * (`credit` in, the credit side of `credit_applied` and credit refunds out).
 * Members with none are absent.
 */
export function unappliedCredit(allocations: AllocRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of allocations) {
    if (refId(a.payment_request) != null) continue;
    const m = refId(a.member);
    if (!m) continue;
    out.set(m, (out.get(m) ?? 0) + cents(a.amount));
  }
  for (const [m, c] of out) if (c <= 0) out.delete(m);
  return out;
}
