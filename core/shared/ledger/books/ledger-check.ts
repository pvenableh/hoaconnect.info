/**
 * Books-check rules for the fund ledger (docs/spec-fund-ledger.md §10; package L.3). Pure.
 *
 *   R-L1 every stored entry sums to zero in each fund; due to / due from are reciprocal
 *   R-L2 `1100` by charge equals what each charge still owes
 *   R-L3 `2100` with no charge, by member, equals unapplied credit
 *   R-L4 stored equals derived: re-deriving every source gives the stored entries
 *   R-L5 each fund's cash-like accounts equal `fundBalances` (movement since its opening)
 *   R-L6 a payment's fund equals its charge's fund, or a due to / due from pair ties them
 *   R-L7 each fund's opening balance equals its cash in the opening entry
 *   R-L8 nothing waits in 1050 or 1060 for more than ten days
 *   R-L9 the trial balance sums to zero, in each fund and together
 *   R-L10 each number in spec-one-set-of-books equals its ledger figure (one-set-of-books.ts)
 *   R-L11 each bank loan's `2300` balance equals what the loan's own record says is owed
 */
import { cents } from "../../money/charge-corrections";
import { fundBalances, unappliedCredit, type AllocRow, type ExpenseRow, type FundRow, type TransferRow } from "../../funds/balances";
import type { LoanMoneyRow } from "../../loans/money";
import { loanOwedOn, type LoanRows } from "./derive-loans";
import { validateEntry } from "./validate";
import { trialBalance } from "./trial-balance";
import { lineSignature, type DeriveResult, type StoredEntry } from "./derive";
import type { DraftEntry } from "./draft";
import { checkOneSetOfBooks, type OneSetOfBooksInput } from "./one-set-of-books";

export interface LedgerCheckResult {
  rule: string;
  title: string;
  ok: boolean;
  checked: number;
  skipped?: string;
  failures: Array<{ message: string; rows: string[] }>;
}

export interface LedgerCheckInput {
  derived: DeriveResult;
  stored: readonly StoredEntry[];
  today: string;
  charges: Array<{ id: string; status?: string | null; fund?: unknown; amount?: unknown; amount_remaining?: unknown }>;
  operatingFund?: string | null;
  /** R-L7 runs only when the opening rows are read (the opening entry is derived). */
  opening?: boolean;
  /** The fees the community covered (what the screens count as spending); R-L5 needs them for fund balances. */
  coveredFees?: ReadonlyArray<never> | any[];
  allocations: AllocRow[];
  funds: FundRow[];
  expenses: ExpenseRow[];
  transfers: TransferRow[];
  /** Loan money by fund (`loanMoneyRows`), for R-L5. */
  loans: readonly LoanMoneyRow[];
  /** R-L11: the loans and their history. Omitted: no loans. */
  loanRows?: LoanRows;
  /** R-L10, when the caller has the rows the screens read (omitted: not checked). */
  oneSet?: Omit<OneSetOfBooksInput, "stored">;
}

const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
const usd = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toFixed(2)}`;

export function checkLedger(input: LedgerCheckInput): LedgerCheckResult[] {
  const out: LedgerCheckResult[] = [];
  const add = (rule: string, title: string, checked: number, failures: LedgerCheckResult["failures"], skipped?: string) =>
    out.push({ rule, title, ok: failures.length === 0, checked, failures, ...(skipped ? { skipped } : {}) });
  const allLines = input.stored.flatMap((e) => e.lines.map((l) => ({ ...l, entry: e.id })));

  // R-L1
  {
    const failures: LedgerCheckResult["failures"] = [];
    for (const e of input.stored) {
      const problems = validateEntry({ lines: e.lines, source_key: e.source_key } as unknown as DraftEntry).filter(
        (p) => p.code === "fund_unbalanced" || p.code === "counter_fund_unpaired",
      );
      for (const p of problems) failures.push({ message: `${e.source_key}: ${p.message}`, rows: [`ledger_entries/${e.id}`] });
    }
    add("R-L1", "Every entry balances in each fund", input.stored.length, failures);
  }

  // R-L2: receivable by charge = what the charge still owes, for the charges that have posted.
  {
    const failures: LedgerCheckResult["failures"] = [];
    const byCharge = new Map<string, number>();
    for (const l of allLines) if (l.account === "1100" && l.charge) byCharge.set(l.charge, (byCharge.get(l.charge) ?? 0) + l.amount_cents);
    let checked = 0;
    for (const c of input.charges) {
      const got = byCharge.get(c.id);
      if (got === undefined) continue;
      checked++;
      const expected = c.status === "canceled" ? 0 : cents(c.amount_remaining ?? c.amount);
      if (got !== expected) failures.push({ message: `Charge ${c.id.slice(0, 8)}: ledger receivable ${usd(got)}, charge owes ${usd(expected)}`, rows: [`payment_requests/${c.id}`] });
    }
    add("R-L2", "Receivable equals what owners owe", checked, failures);
  }

  // R-L3
  {
    const failures: LedgerCheckResult["failures"] = [];
    const ledger = new Map<string, number>();
    for (const l of allLines) if (l.account === "2100" && !l.charge && l.member) ledger.set(l.member, (ledger.get(l.member) ?? 0) - l.amount_cents);
    const held = unappliedCredit(input.allocations);
    const members = new Set([...ledger.keys(), ...held.keys()]);
    for (const m of members) {
      const a = Math.max(0, ledger.get(m) ?? 0);
      const b = held.get(m) ?? 0;
      if (a !== b) failures.push({ message: `Member ${m.slice(0, 8)}: ledger holds ${usd(a)} paid ahead, credit held is ${usd(b)}`, rows: [`hoa_members/${m}`] });
    }
    add("R-L3", "Credit held equals paid ahead", members.size, failures);
  }

  // R-L4
  {
    const failures: LedgerCheckResult["failures"] = [];
    const reversed = new Set(input.stored.filter((s) => s.reverses).map((s) => s.reverses as string));
    const storedBy = new Map<string, StoredEntry>();
    for (const s of input.stored) if (s.kind !== "reversal" && !reversed.has(s.id)) storedBy.set(s.source_key.replace(/~\d+$/, ""), s);
    const derivedBy = new Map(input.derived.entries.map((d) => [d.source_key, d]));
    for (const [key, d] of derivedBy) {
      const s = storedBy.get(key);
      if (!s) failures.push({ message: `${key} should be in the ledger and is not`, rows: [] });
      else if (lineSignature(s.lines) !== lineSignature(d.lines)) failures.push({ message: `${key} differs from what its source row posts`, rows: [`ledger_entries/${s.id}`] });
    }
    for (const [key, s] of storedBy) {
      if (s.kind === "adjusting" || s.kind === "closing" || s.kind === "opening") continue;
      if (!derivedBy.has(key)) failures.push({ message: `${key} is in the ledger and nothing posts it now`, rows: [`ledger_entries/${s.id}`] });
    }
    add("R-L4", "Stored equals derived", derivedBy.size, failures);
  }

  // R-L5
  {
    const failures: LedgerCheckResult["failures"] = [];
    const balances = fundBalances({ funds: input.funds, allocations: input.allocations, expenses: input.expenses, transfers: input.transfers, coveredFees: input.coveredFees ?? [], loans: input.loans, asOf: input.today });
    const cash = new Set(["1000", "1050", "1060", "1200", "2200"]);
    const byFund = new Map<string, number>();
    for (const l of allLines) if (cash.has(l.account)) byFund.set(l.fund, (byFund.get(l.fund) ?? 0) + l.amount_cents);
    let checked = 0;
    let withOpening = 0;
    for (const b of balances) {
      const dated = !!input.funds.find((x) => x.id === b.fundId)?.opening_balance_date;
      if (dated && !input.opening) {
        withOpening++;
        continue;
      }
      checked++;
      // With the opening entry (L28) in the ledger, a dated fund's cash starts from its opening balance.
      const expected = dated ? cents(b.balance) : cents(b.balance) - cents(b.opening);
      const got = byFund.get(b.fundId) ?? 0;
      if (got !== expected) failures.push({ message: `${b.name ?? b.fundId}: ledger cash ${usd(got)}, fund balance ${usd(expected)}`, rows: [`finance_funds/${b.fundId}`] });
    }
    add("R-L5", "Ledger cash equals fund balances", checked, failures, withOpening ? `${withOpening} fund(s) with an opening date left out until the opening entry (L28) is built` : undefined);
  }

  // R-L9
  {
    const failures: LedgerCheckResult["failures"] = [];
    const tb = trialBalance(allLines);
    for (const [fund, t] of tb.fundTotals) if (t !== 0) failures.push({ message: `Fund ${fund.slice(0, 8)} sums to ${usd(t)}`, rows: [`finance_funds/${fund}`] });
    if (tb.total !== 0) failures.push({ message: `All funds together sum to ${usd(tb.total)}`, rows: [] });
    add("R-L9", "The trial balance sums to zero", tb.byFund.size, failures);
  }

  // R-L10 (package L.4)
  if (input.oneSet) {
    const r = checkOneSetOfBooks({ ...input.oneSet, stored: input.stored });
    add("R-L10", "Every number in One Set of Books equals its ledger figure", r.checked, r.failures, r.left.length ? `Left out until the ledger carries them: ${r.left.join("; ")}` : undefined);
  } else add("R-L10", "Every number in One Set of Books equals its ledger figure", 0, [], "Not checked: no screen rows given");

  // R-L11: what the ledger says each bank loan owes is what its record says. Debt typed by hand names no loan and is listed apart.
  {
    const failures: LedgerCheckResult["failures"] = [];
    const owed = new Map<string, number>();
    let byHand = 0;
    for (const l of allLines) {
      if (l.account !== "2300") continue;
      if (l.loan) owed.set(l.loan, (owed.get(l.loan) ?? 0) - l.amount_cents);
      else byHand -= l.amount_cents;
    }
    const loans = input.opening ? (input.loanRows?.loans ?? []) : [];
    for (const loan of loans) {
      const want = loanOwedOn(loan, input.loanRows!, input.today).owed;
      const got = owed.get(loan.id) ?? 0;
      owed.delete(loan.id);
      if (got !== (want ?? 0)) failures.push({ message: `Loan ${loan.id.slice(0, 8)}: the ledger owes ${usd(got)}, the loan's record ${want == null ? "does not say what is owed" : `says ${usd(want)}`}`, rows: [`hoa_loans/${loan.id}`] });
    }
    if (input.opening) for (const [loan, got] of owed) if (got) failures.push({ message: `The ledger owes ${usd(got)} on loan ${loan.slice(0, 8)}, which is not recorded`, rows: [`hoa_loans/${loan}`] });
    add("R-L11", "What is owed on each bank loan equals its record", loans.length, failures, byHand ? `${usd(byHand)} owed by adjusting entries that name no loan` : undefined);
  }

  // R-L6: a payment allocation's fund equals its charge's fund, or the funds are tied by a due to / due from pair.
  {
    const failures: LedgerCheckResult["failures"] = [];
    const chargeFund = new Map(input.charges.map((c) => [c.id, c.fund ? idOf(c.fund) : null]));
    // The pairs that sit in a transaction's own entries.
    const pairsOf = (tx: string | null) => {
      const set = new Set<string>();
      for (const e of input.stored)
        if (tx && e.source_key.includes(`:payment_transactions:${tx}`))
          for (const l of e.lines) if ((l.account === "1200" || l.account === "2200") && l.counter_fund) set.add([l.fund, l.counter_fund].sort().join("|"));
      return set;
    };
    const operating = input.operatingFund ?? null;
    let checked = 0;
    for (const a of input.allocations) {
      const charge = idOf(a.payment_request);
      if (!charge || a.kind !== "payment") continue;
      const cf = chargeFund.get(charge) ?? operating;
      const af = idOf(a.fund) ?? operating;
      if (!cf || !af) continue;
      checked++;
      if (cf !== af && !pairsOf(idOf(a.transaction)).has([cf, af].sort().join("|")))
        failures.push({ message: `A payment of ${usd(cents(a.amount))} sits in fund ${af.slice(0, 8)} but its charge is in fund ${cf.slice(0, 8)}, and no due to / due from line ties them`, rows: [`payment_requests/${charge}`] });
    }
    add("R-L6", "A payment's fund equals its charge's fund, or a due to / due from pair ties them", checked, failures);
  }

  // R-L7: each fund's opening balance equals its cash in the opening entry.
  if (input.opening) {
    const failures: LedgerCheckResult["failures"] = [];
    let checked = 0;
    const cash = new Map<string, number>();
    // An opening entry that was corrected stays beside its reversal: only what stands counts.
    const undone = new Set(input.stored.map((e) => e.reverses).filter(Boolean));
    for (const e of input.stored) if (e.kind === "opening" && !undone.has(e.id)) for (const l of e.lines) if (l.account === "1000") cash.set(l.fund, (cash.get(l.fund) ?? 0) + l.amount_cents);
    for (const f of input.funds) {
      if (!f.opening_balance_date && !cents(f.opening_balance)) continue;
      checked++;
      const want = cents(f.opening_balance);
      const got = cash.get(f.id) ?? 0;
      if (got !== want) failures.push({ message: `${f.name ?? f.id}: opening balance ${usd(want)}, opening entry holds ${usd(got)} in cash`, rows: [`finance_funds/${f.id}`] });
    }
    add("R-L7", "Opening balances equal the opening entry", checked, failures);
  } else add("R-L7", "Opening balances equal the opening entry", 0, [], "Not checked: no opening rows given");

  // R-L8: nothing waits in "payments not yet deposited" or "Stripe in transit" for more than ten days.
  {
    const failures: LedgerCheckResult["failures"] = [];
    const cut = new Date(`${input.today}T00:00:00Z`);
    cut.setUTCDate(cut.getUTCDate() - 10);
    const cutoff = cut.toISOString().slice(0, 10);
    const dated = input.stored.flatMap((e) => e.lines.map((l) => ({ ...l, date: e.entry_date ?? `${e.period}-01` })));
    let checked = 0;
    for (const account of ["1050", "1060"]) {
      for (const fund of new Set(dated.filter((l) => l.account === account).map((l) => l.fund))) {
        checked++;
        const mine = dated.filter((l) => l.account === account && l.fund === fund);
        const now = mine.reduce((s, l) => s + l.amount_cents, 0);
        const then = mine.filter((l) => l.date <= cutoff).reduce((s, l) => s + l.amount_cents, 0);
        const stuck = Math.min(now, then);
        if (stuck > 0) failures.push({ message: `${usd(stuck)} has waited in ${account === "1050" ? "payments not yet deposited" : "Stripe in transit"} since before ${cutoff} (fund ${fund.slice(0, 8)})`, rows: [`finance_funds/${fund}`] });
      }
    }
    add("R-L8", "No money waits past ten days without a deposit or payout", checked, failures);
  }

  return out;
}
