/**
 * The invariants the writer enforces before it saves (docs/spec-fund-ledger.md
 * §2 "Invariants the writer enforces before it saves"). Package L.1.
 *
 * An entry that fails any of these is not saved, and the source write fails
 * with it. The locked-month check is separate (`lockedPeriodProblem`) because
 * it needs the community's signed-off months.
 *
 * Pure: no I/O.
 */
import { COUNTER_FUND_ACCOUNTS, isAccountCode } from "../chart";
import type { DraftEntry } from "./draft";

export type LedgerProblemCode =
  | "no_lines"
  | "unknown_account"
  | "not_cents"
  | "no_fund"
  | "fund_unbalanced"
  | "counter_fund_unpaired"
  | "missing_bank_account"
  | "bank_account_off_cash"
  | "missing_counter_fund"
  | "counter_fund_is_fund"
  | "missing_charge"
  | "missing_member"
  | "locked_period";

export interface LedgerProblem {
  code: LedgerProblemCode;
  message: string;
  fund?: string;
  line_no?: number;
}

const PAIRS: ReadonlyArray<[string, string]> = [
  ["1200", "2200"],
  ["1210", "2210"],
];

/** Every §2 invariant but the lock. Empty when the entry may be saved. */
export function validateEntry(entry: DraftEntry): LedgerProblem[] {
  const problems: LedgerProblem[] = [];
  if (!entry.lines.length) problems.push({ code: "no_lines", message: "An entry needs lines" });

  const sums = new Map<string, number>();
  entry.lines.forEach((l, i) => {
    const line_no = i + 1;
    if (!isAccountCode(l.account)) problems.push({ code: "unknown_account", message: `Line ${line_no}: unknown account ${l.account}`, line_no });
    if (!Number.isSafeInteger(l.amount_cents))
      problems.push({ code: "not_cents", message: `Line ${line_no}: amount must be whole cents`, line_no });
    if (!l.fund) problems.push({ code: "no_fund", message: `Line ${line_no}: a line never stores a null fund`, line_no });
    sums.set(l.fund, (sums.get(l.fund) ?? 0) + l.amount_cents);
    // Chart "Per" references (§3) and `ledger_lines` notes (§2).

    if (l.account === "1000" && !l.bank_account)
      problems.push({ code: "missing_bank_account", message: `Line ${line_no}: a 1000 line needs its bank account`, line_no });
    if (l.account !== "1000" && l.bank_account)
      problems.push({ code: "bank_account_off_cash", message: `Line ${line_no}: only 1000 lines carry a bank account`, line_no });
    if (COUNTER_FUND_ACCOUNTS.includes(l.account)) {
      if (!l.counter_fund)
        problems.push({ code: "missing_counter_fund", message: `Line ${line_no}: a ${l.account} line needs its counter fund`, line_no });
      else if (l.counter_fund === l.fund)
        problems.push({ code: "counter_fund_is_fund", message: `Line ${line_no}: counter fund equals the line's fund`, line_no });
    }
    if (l.account === "1100" && !l.charge)
      problems.push({ code: "missing_charge", message: `Line ${line_no}: a 1100 line needs its charge`, line_no });
    if ((l.account === "1100" || l.account === "2100") && !l.member)
      problems.push({ code: "missing_member", message: `Line ${line_no}: a ${l.account} line needs its member`, line_no });
  });

  for (const [fund, sum] of sums) {
    if (sum !== 0) problems.push({ code: "fund_unbalanced", message: `Fund ${fund} sums to ${sum} cents, not 0`, fund });
  }

  // For every pair of funds F and G: F's 1200 naming G = −(G's 2200 naming F); same for 1210/2210.
  for (const [asset, liability] of PAIRS) {
    const total = (acct: string, fund: string, counter: string) =>
      entry.lines
        .filter((l) => l.account === acct && l.fund === fund && l.counter_fund === counter)
        .reduce((s, l) => s + l.amount_cents, 0);
    const pairs = new Set<string>();
    for (const l of entry.lines) {
      if ((l.account === asset || l.account === liability) && l.counter_fund) {
        const [f, g] = l.account === asset ? [l.fund, l.counter_fund] : [l.counter_fund, l.fund];
        pairs.add(`${f}\u0000${g}`);
      }
    }
    for (const p of pairs) {
      const [f, g] = p.split("\u0000") as [string, string];
      const a = total(asset, f, g);
      const b = total(liability, g, f);
      if (a !== -b)
        problems.push({
          code: "counter_fund_unpaired",
          message: `${asset} in ${f} naming ${g} (${a}) does not match ${liability} in ${g} naming ${f} (${b})`,
          fund: f,
        });
    }
  }
  return problems;
}

/** Throw with every problem when the entry may not be saved. */
export function assertValidEntry(entry: DraftEntry): DraftEntry {
  const problems = validateEntry(entry);
  if (problems.length) throw new Error(`${entry.rule} ${entry.source_key}: ${problems.map((p) => p.message).join("; ")}`);
  return entry;
}

/**
 * The lock invariant: `entry_date` is not in a signed-off month, unless `kind`
 * is `adjusting` in an open fiscal year (spec-month-close §5). Null when allowed.
 */
export function lockedPeriodProblem(
  entry: Pick<DraftEntry, "entry_date" | "period" | "kind">,
  lockedPeriods: ReadonlySet<string>,
  opts: { fiscalYearOpen?: boolean } = {},
): LedgerProblem | null {
  // Judged on the date itself too, so a draft whose `period` disagrees with its date cannot slip past (C.2).
  const month = String(entry.entry_date ?? "").slice(0, 7);
  if (!lockedPeriods.has(entry.period) && !lockedPeriods.has(month)) return null;
  // The caller says whether the entry's fiscal year is open; unknown is refused.
  if (entry.kind === "adjusting" && opts.fiscalYearOpen === true) return null;
  // The year-end closing entry is dated the last day of the year, in a month already signed off; it is written only by the year close (spec §4 L34).
  // Never into a year that is already closed (C.2: ledger_years.state).
  if (entry.kind === "closing" && opts.fiscalYearOpen !== false) return null;
  const which = lockedPeriods.has(entry.period) ? entry.period : month;
  return { code: "locked_period", message: `${which} is signed off; ${entry.entry_date} cannot take a ${entry.kind} entry` };
}
