/**
 * Fund balances from rows that already exist (docs/spec-funds.md §5). Pure.
 * Fund tagging, not fund accounting: a balance is opening + money in − money
 * out + transfers in − transfers out. Rows come as Directus returns them
 * (money in dollars, ids or expanded relations); the math is in cents.
 *
 * - Money in: every allocation row on the fund (refunds are negative).
 * - Money out: expenses that are `paid` (Q6); committed ones are not cash.
 * - Transfers: `done` only.
 * - A null fund reads as the org's operating fund.
 * - Rows dated before a fund's `opening_balance_date` are inside the opening
 *   balance and skipped; rows after `asOf` are skipped.
 */
import { cents, fromCents } from "#core/shared/money/charge-corrections";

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
  fund?: Ref;
  member?: Ref;
  payment_request?: Ref;
  kind: "payment" | "credit" | "credit_applied" | "refund" | string;
  amount: unknown;
  date?: string | null;
}

export interface ExpenseRow {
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
}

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

export function fundBalances(input: {
  funds: FundRow[];
  allocations: AllocRow[];
  expenses: ExpenseRow[];
  transfers: TransferRow[];
  asOf?: string;
}): FundBalance[] {
  const asOf = day(input.asOf ?? null);
  const operating = operatingFundOf(input.funds);
  const byId = new Map(input.funds.map((f) => [f.id, f]));
  const acc = new Map(input.funds.map((f) => [f.id, { in: 0, out: 0, tIn: 0, tOut: 0 }]));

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
    const id = counts(a.fund, a.date);
    if (id) acc.get(id)!.in += cents(a.amount);
  }
  for (const e of input.expenses) {
    if (e.status !== "paid") continue;
    const id = counts(e.fund, e.paid_date ?? e.expense_date);
    if (id) acc.get(id)!.out += cents(e.amount);
  }
  for (const t of input.transfers) {
    if (t.status !== "done") continue;
    const amount = cents(t.amount);
    const from = counts(t.from_fund, t.date);
    const to = counts(t.to_fund, t.date);
    if (from) acc.get(from)!.tOut += amount;
    if (to) acc.get(to)!.tIn += amount;
  }

  return input.funds.map((f) => {
    const a = acc.get(f.id)!;
    const opening = cents(f.opening_balance);
    const balance = opening + a.in - a.out + a.tIn - a.tOut;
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
 * less done transfers from Operating to it, plus done transfers from it to
 * Operating. A negative figure means the fund owes Operating instead. Zero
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
  operatingFundId: string;
  /** The funds, for their opening-balance dates. Omitted: nothing is cut. */
  funds?: readonly Pick<FundRow, "id" | "opening_balance_date">[];
}): Array<{ from: string; to: string; amountCents: number }> {
  const op = input.operatingFundId;
  const owed = new Map<string, number>();
  const opens = new Map((input.funds ?? []).map((f) => [f.id, day(f.opening_balance_date)]));
  // A row on `fund` counts unless it is dated before that fund's opening date.
  const since = (fund: string, date: string | null | undefined) => {
    const from = opens.get(fund);
    const d = day(date);
    return !from || !d || d >= from;
  };
  const add = (fund: string, c: number, date?: string | null) => {
    if (since(fund, date)) owed.set(fund, (owed.get(fund) ?? 0) + c);
  };

  for (const a of input.allocations) {
    const id = refId(a.fund) ?? op;
    if (id !== op) add(id, cents(a.amount), a.date);
  }
  for (const e of input.expenses ?? []) {
    if (e.status !== "paid") continue;
    const id = refId(e.fund) ?? op;
    if (id !== op) add(id, -cents(e.amount), e.paid_date ?? e.expense_date);
  }
  for (const t of input.transfers) {
    if (t.status !== "done") continue;
    const from = refId(t.from_fund) ?? op;
    const to = refId(t.to_fund) ?? op;
    if (from === op && to !== op) add(to, -cents(t.amount), t.date);
    else if (to === op && from !== op) add(from, cents(t.amount), t.date);
  }

  const out: Array<{ from: string; to: string; amountCents: number }> = [];
  for (const [fund, c] of owed) {
    if (c > 0) out.push({ from: op, to: fund, amountCents: c });
    else if (c < 0) out.push({ from: fund, to: op, amountCents: -c });
  }
  return out;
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
