/**
 * Adjusting entries typed or loaded by hand (docs/spec-month-close.md §5; package C.3, rule L33). Pure.
 *
 * An entry is a date, a memo and lines: fund, account, a debit or a credit. It waits for a second person to
 * approve it; only then does the app write it (`postL33Adjusting`). The board never sees the word "journal":
 * the screen says "year-end adjustment".
 */
import { ACCOUNT_CODES, ADJUSTING_FORBIDDEN, accountOf, isAccountCode, type AccountCode } from "../chart";
import { COUNTER_FUND_ACCOUNTS } from "../chart";
import { periodOf } from "../books/draft";

export interface AdjustingLineInput {
  fund: string;
  account: string;
  /** Whole cents, positive; one of debit and credit per line. */
  debit_cents?: number;
  credit_cents?: number;
  counter_fund?: string | null;
}

export interface AdjustingInput {
  date: string;
  memo?: string | null;
  reference?: string | null;
  reverse_next_year?: boolean;
  lines: readonly AdjustingLineInput[];
}

export interface Problem {
  message: string;
  /** The CSV row (1 = first data row) or the line number, when it helps. */
  row?: number;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const usd = (c: number) => `$${(Math.abs(c) / 100).toFixed(2)}`;

/** Plain-words checks of one entry. Empty means it can be proposed. */
export function checkAdjustingInput(input: AdjustingInput, ctx: { fundIds: ReadonlySet<string>; fiscalYear: { starts_on: string; ends_on: string; closed: boolean } }): Problem[] {
  const out: Problem[] = [];
  if (!ISO.test(input.date)) out.push({ message: "Give the date as a day, like 2026-12-31." });
  else {
    if (ctx.fiscalYear.closed) out.push({ message: "This fiscal year is closed. A correction goes in the year that is open." });
    else if (input.date < ctx.fiscalYear.starts_on || input.date > ctx.fiscalYear.ends_on) out.push({ message: `The date must fall inside the fiscal year (${ctx.fiscalYear.starts_on} to ${ctx.fiscalYear.ends_on}).` });
  }
  if (!input.lines.length) out.push({ message: "Add at least two lines." });
  const perFund = new Map<string, number>();
  input.lines.forEach((l, i) => {
    const n = i + 1;
    if (!ctx.fundIds.has(l.fund)) out.push({ row: n, message: `Line ${n}: choose one of the community's funds.` });
    if (!isAccountCode(l.account)) {
      out.push({ row: n, message: `Line ${n}: ${l.account || "an account"} is not one of the accounts the app keeps.` });
    } else if (ADJUSTING_FORBIDDEN.includes(l.account)) {
      out.push({ row: n, message: `Line ${n}: ${accountOf(l.account).name} can only change through the app's own records (a payment, a waiver, money paid ahead).` });
    } else if (COUNTER_FUND_ACCOUNTS.includes(l.account) && !l.counter_fund) {
      out.push({ row: n, message: `Line ${n}: say which other fund this money is owed to or by.` });
    }
    const d = l.debit_cents ?? 0;
    const c = l.credit_cents ?? 0;
    if (!Number.isInteger(d) || !Number.isInteger(c) || d < 0 || c < 0) out.push({ row: n, message: `Line ${n}: amounts are whole cents, not negative.` });
    if (d && c) out.push({ row: n, message: `Line ${n}: put the amount in one column, not both.` });
    if (!d && !c) out.push({ row: n, message: `Line ${n}: the amount is empty.` });
    perFund.set(l.fund, (perFund.get(l.fund) ?? 0) + d - c);
  });
  for (const [fund, sum] of perFund) {
    if (sum !== 0) out.push({ message: `The ${fund} fund is off by ${usd(sum)}: each fund's lines must add up on their own.` });
  }
  // Due to / due from pairs (spec-fund-ledger §2 invariants): what fund F owes G on its lines must be matched by G's lines naming F.
  for (const pair of [["1200", "2200"], ["1210", "2210"]] as const) {
    const net = new Map<string, number>();
    for (const l of input.lines) {
      if (!pair.includes(l.account as never) || !l.counter_fund) continue;
      const amt = (l.debit_cents ?? 0) - (l.credit_cents ?? 0);
      net.set(`${l.fund}>${l.counter_fund}`, (net.get(`${l.fund}>${l.counter_fund}`) ?? 0) + amt);
    }
    for (const [k, v] of net) {
      const [a, b] = k.split(">") as [string, string];
      if (v + (net.get(`${b}>${a}`) ?? 0) !== 0) {
        out.push({ message: `The money one fund owes another (${a} and ${b}) must be entered on both funds, for the same amount, one as "due to" and one as "due from".` });
        break;
      }
    }
  }
  return out;
}

/** Signed lines the posting function takes: debit positive, credit negative. */
export function signedLines(input: AdjustingInput): Array<{ fund: string; account: AccountCode; amount_cents: number; counter_fund?: string | null }> {
  return input.lines.map((l) => ({ fund: l.fund, account: l.account as AccountCode, amount_cents: (l.debit_cents ?? 0) - (l.credit_cents ?? 0), counter_fund: l.counter_fund ?? null }));
}

// ── CSV load ───────────────────────────────────────────────────────────────

/** Splits one CSV line, honouring double quotes. */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const COLUMNS = ["date", "fund", "account", "debit", "credit", "memo", "reference"] as const;

const toCents = (s: string): number | null => {
  const t = s.replace(/[$,\s]/g, "");
  if (!t) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
};

export interface LoadedEntries {
  entries: Array<AdjustingInput & { reference: string }>;
  /** Every failing row. When there is any, nothing is written. */
  problems: Problem[];
}

/**
 * Columns `date, fund, account, debit, credit, memo, reference`; one entry per `reference`. `fundByName` maps a
 * fund's name (any case) to its id. Reports every failing row and returns no entries when any fail.
 */
export function parseAdjustingCsv(text: string, fundByName: ReadonlyMap<string, string>, ctx: Parameters<typeof checkAdjustingInput>[1]): LoadedEntries {
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const problems: Problem[] = [];
  if (!rows.length) return { entries: [], problems: [{ message: "The file is empty." }] };
  const head = splitCsv(rows[0]!).map((h) => h.toLowerCase());
  const missing = COLUMNS.filter((c) => c !== "memo" && !head.includes(c));
  if (missing.length) return { entries: [], problems: [{ message: `The first row needs these columns: ${COLUMNS.join(", ")}. Missing: ${missing.join(", ")}.` }] };
  const col = (cells: string[], name: string) => cells[head.indexOf(name)] ?? "";
  const byRef = new Map<string, AdjustingInput & { reference: string; rows: number[] }>();
  rows.slice(1).forEach((raw, idx) => {
    const n = idx + 1;
    const cells = splitCsv(raw);
    const fund = fundByName.get(col(cells, "fund").toLowerCase());
    if (!fund) problems.push({ row: n, message: `Row ${n}: "${col(cells, "fund")}" is not one of the community's funds.` });
    const debit = toCents(col(cells, "debit"));
    const credit = toCents(col(cells, "credit"));
    if (debit == null || credit == null) problems.push({ row: n, message: `Row ${n}: the debit and credit columns hold amounts like 1250.00.` });
    const reference = col(cells, "reference");
    if (!reference) problems.push({ row: n, message: `Row ${n}: the reference ties the lines of one entry together; it is empty.` });
    const date = col(cells, "date");
    const e = byRef.get(reference) ?? { reference, date, memo: col(cells, "memo") || null, lines: [] as AdjustingLineInput[], rows: [] as number[] };
    if (e.date !== date) problems.push({ row: n, message: `Row ${n}: lines with reference "${reference}" must share one date.` });
    e.lines = [...e.lines, { fund: fund ?? "", account: col(cells, "account"), debit_cents: debit ?? 0, credit_cents: credit ?? 0 }];
    e.rows.push(n);
    byRef.set(reference, e);
  });
  const entries = [...byRef.values()];
  for (const e of entries) {
    for (const p of checkAdjustingInput(e, ctx)) {
      // Name the row in the file, not the line within the entry.
      const row = p.row != null ? e.rows[p.row - 1] : e.rows[0];
      problems.push({ row, message: p.row != null ? p.message.replace(/^Line \d+/, `Row ${row}`) : `Entry "${e.reference}": ${p.message}` });
    }
  }
  return problems.length ? { entries: [], problems } : { entries: entries.map(({ rows: _r, ...rest }) => rest), problems: [] };
}

// ── Approval ───────────────────────────────────────────────────────────────

/** `accountant` when the author holds the accountant set (adjust_approve without being a board member who is not an accountant); else `board`. */
export const madeByOf = (authorHoldsAccountantSet: boolean): "accountant" | "board" => (authorHoldsAccountantSet ? "accountant" : "board");

/**
 * May `approver` approve an entry `author` entered? The author never approves their own (call 13). When only two
 * people hold `adjust_approve` between them, the approver must be an officer or board member.
 */
export function adjustingApprovalRefusal(input: { author: string; approver: string; approverHoldsGrant: boolean; holders: ReadonlySet<string>; approverIsOfficerOrBoard: boolean }): string | null {
  if (!input.approverHoldsGrant) return "You do not hold the right to approve year-end adjustments.";
  if (input.approver === input.author) return "A different person has to approve this: you entered it.";
  if (input.holders.size <= 2 && !input.approverIsOfficerOrBoard) return "With only two people able to approve adjustments, the second must be an officer or board member.";
  return null;
}

export const ADJUSTING_ACCOUNT_CODES = ACCOUNT_CODES.filter((c) => !ADJUSTING_FORBIDDEN.includes(c));
export { periodOf };
