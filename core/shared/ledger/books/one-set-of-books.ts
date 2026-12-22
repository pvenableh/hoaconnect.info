/**
 * One rule proving each number in docs/spec-one-set-of-books.md equals its ledger figure (package L.4).
 * Pure. No screen reads the ledger: the screens keep their own readers, and this rule is the referee.
 *
 *   Outstanding  `summariseMoney().outstanding` (total and by fund)   = the `1100` balance (gross)
 *   Collected    `summariseMoney().collected` (this month), `collectedCents` (all time)
 *                                                                     = Cr `1100` and `2100`-with-a-charge in payment entries
 *   Income       `incomeEntriesFromAllocations` (total and by fund)   = Cr `1100` and `2100` (any) in payment entries
 *
 * Outstanding is compared over the charges that have fallen due: the ledger posts a charge on its due day
 * (spec-fund-ledger §4 L1), while the screens also count charges due later. Taken by the run (plan §7).
 * Collected and income cover payments (L4, L5, L7, L8), credit applied and refunds (L9, L11), lost disputes (L13)
 * and named unidentified money (L23). A plan's instalments and opening balances count from approval (L27, L29).
 */
import { collectedCents, summariseMoney, type SummaryAllocation, type SummaryCharge } from "../../money/summary";
import { incomeEntriesFromAllocations } from "../../reporting/ledger";
import { cents } from "../../money/charge-corrections";
import type { StoredEntry } from "./derive";

export interface OneSetOfBooksInput {
  today: string;
  mode: "test" | "live" | null;
  operatingFund: string;
  stored: readonly StoredEntry[];
  charges: readonly SummaryCharge[];
  allocations: readonly SummaryAllocation[];
  funds: ReadonlyArray<{ id: string; name?: string | null; kind?: string | null }>;
}

const PAYMENT_RULE = /^(rev:)?(L4|L5|L7|L9|L11|L13|L23):/;
const usd = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toFixed(2)}`;

export function checkOneSetOfBooks(input: OneSetOfBooksInput): { checked: number; failures: Array<{ message: string; rows: string[] }>; left: string[] } {
  const failures: Array<{ message: string; rows: string[] }> = [];
  let checked = 0;
  const same = (what: string, screen: number, ledger: number, rows: string[] = []) => {
    checked++;
    if (screen !== ledger) failures.push({ message: `${what}: the screens say ${usd(screen)}, the ledger says ${usd(ledger)}`, rows });
  };
  // Reversals and what they undid cancel, so every entry is summed.
  const lines = input.stored.flatMap((e) => e.lines.map((l) => ({ ...l, key: e.source_key, period: e.period })));

  const left: string[] = [];

  // Outstanding
  // A plan's instalments and an opening balance post when approved, not on their due day (L27, L29), so they count at once.
  const due = input.charges.filter((c) => !!c.due_date && (String(c.due_date).slice(0, 10) <= input.today || c.source === "plan" || c.source === "opening"));
  const summary = summariseMoney({ today: input.today, allocations: input.allocations, charges: due, funds: input.funds, mode: input.mode });
  const receivable = lines.filter((l) => l.account === "1100");
  const owedFunds = new Set([...summary.outstanding.byFund.map((f) => f.fundId ?? input.operatingFund), ...receivable.map((l) => l.fund)]);
  same("Dues owed", cents(summary.outstanding.amount), receivable.reduce((s, l) => s + l.amount_cents, 0));
  for (const f of owedFunds) {
    const screen = summary.outstanding.byFund.filter((x) => (x.fundId ?? input.operatingFund) === f).reduce((s, x) => s + cents(x.amount), 0);
    same(`Dues owed in fund ${f.slice(0, 8)}`, screen, receivable.filter((l) => l.fund === f).reduce((s, l) => s + l.amount_cents, 0), [`finance_funds/${f}`]);
  }

  // Collected and income, from the payment entries.
  const pay = lines.filter((l) => PAYMENT_RULE.test(l.key));
  const owner = (l: (typeof pay)[number]) => l.account === "1100" || l.account === "2100";
  const toCharge = (l: (typeof pay)[number]) => owner(l) && !!l.charge;
  const moneyIn = (pick: (l: (typeof pay)[number]) => boolean, fund?: string) =>
    -pay.filter((l) => pick(l) && (!fund || l.fund === fund)).reduce((s, l) => s + l.amount_cents, 0);

  const monthIn = -pay.filter((l) => l.period === summary.month.key && toCharge(l)).reduce((s, l) => s + l.amount_cents, 0);
  same(`Collected in ${summary.month.key}`, cents(summary.collected.amount), monthIn);
  same("Collected, all time", collectedCents(input.allocations, input.mode, "0000-01-01", "9999-12-31"), moneyIn(toCharge));

  const income = incomeEntriesFromAllocations(input.allocations as never, new Map(), input.mode);
  same("Income, all time", income.reduce((s, e) => s + cents(e.amount), 0), moneyIn(owner));
  for (const f of new Set([...income.map((e) => e.fund ?? input.operatingFund), ...pay.map((l) => l.fund)])) {
    const screen = income.filter((e) => (e.fund ?? input.operatingFund) === f).reduce((s, e) => s + cents(e.amount), 0);
    same(`Income in fund ${f.slice(0, 8)}`, screen, moneyIn(owner, f), [`finance_funds/${f}`]);
  }
  return { checked, failures, left };
}
