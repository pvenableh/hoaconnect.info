/**
 * Books-check rules for the fund ledger (docs/spec-fund-ledger.md §10; package L.3). Pure.
 *
 *   R-L1 every stored entry sums to zero in each fund; due to / due from are reciprocal
 *   R-L2 `1100` by charge equals what each charge still owes
 *   R-L3 `2100` with no charge, by member, equals unapplied credit
 *   R-L4 stored equals derived: re-deriving every source gives the stored entries
 *   R-L5 each fund's cash-like accounts equal `fundBalances` (movement since its opening)
 *   R-L9 the trial balance sums to zero, in each fund and together
 *   R-L10 each number in spec-one-set-of-books equals its ledger figure (one-set-of-books.ts)
 * R-L6 to R-L8 need the opening entry (L28), payouts (L10) and clearing ages, which are not
 * built yet; they are reported as "Not checked" so the gap shows.
 */
import { cents } from "../../money/charge-corrections";
import { fundBalances, unappliedCredit, type AllocRow, type ExpenseRow, type FundRow, type TransferRow } from "../../funds/balances";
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
  charges: Array<{ id: string; status?: string | null; amount?: unknown; amount_remaining?: unknown }>;
  allocations: AllocRow[];
  funds: FundRow[];
  expenses: ExpenseRow[];
  transfers: TransferRow[];
  /** R-L10, when the caller has the rows the screens read (omitted: not checked). */
  oneSet?: Omit<OneSetOfBooksInput, "stored">;
}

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
    const balances = fundBalances({ funds: input.funds, allocations: input.allocations, expenses: input.expenses, transfers: input.transfers, coveredFees: [], asOf: input.today });
    const cash = new Set(["1000", "1050", "1060", "1200", "2200"]);
    const byFund = new Map<string, number>();
    for (const l of allLines) if (cash.has(l.account)) byFund.set(l.fund, (byFund.get(l.fund) ?? 0) + l.amount_cents);
    let checked = 0;
    let withOpening = 0;
    for (const b of balances) {
      if (input.funds.find((x) => x.id === b.fundId)?.opening_balance_date) {
        withOpening++;
        continue;
      }
      checked++;
      const expected = cents(b.balance) - cents(b.opening);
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

  for (const [rule, title, why] of [
    ["R-L6", "A payment's fund equals its charge's fund", "the per-allocation rule is not built yet; R-L1's pairing covers the money crossing funds"],
    ["R-L7", "Opening balances equal the opening entry", "the opening entry (L28) is not built yet"],
    ["R-L8", "No money left on the way past ten days", "payouts (L10) are not derived yet"],
  ] as const)
    add(rule, title, 0, [], `Not checked: ${why}`);
  return out;
}
