/**
 * Posting rules for the books as a whole: L28 opening entry, L29 opening
 * balance corrected, L33 adjusting entries, L34 year-end closing entry, L37
 * unpaid bills at year end. docs/spec-fund-ledger.md §4, spec-month-close §5,
 * §6.1. Package L.1.
 *
 * Pure: plain rows in, draft entries out.
 */
import { accountOf, ADJUSTING_FORBIDDEN, closesAtYearEnd, expenseAccountFor, type AccountCode } from "../chart";
import {
  bankFund,
  bankLine,
  crossFund,
  dayAfter,
  fundOf,
  makeEntry,
  reverseEntry,
  sourceKey,
  type BankRef,
  type DraftEntry,
  type DraftLine,
  type LedgerContext,
} from "./draft";
import { assertValidEntry } from "./validate";

export interface OpeningInput {
  /** The `books_openings` row (or the organization, when the start date is on `hoa_organizations`). */
  source_collection?: string;
  id: string;
  /** The books start date. */
  start_date: string;
  /** Every fund and its `opening_balance`, in cents. */
  funds: ReadonlyArray<{ id: string; opening_balance_cents: number }>;
  /** Each bank account's opening balance. */
  banks: ReadonlyArray<{ bank: BankRef; balance_cents: number }>;
  /** Opening cash of a fund that sits in another fund's bank account (G3). */
  held_for: ReadonlyArray<{ bank: BankRef; fund: string; cents: number }>;
  /** Owners' open opening charges (`source = opening`, `balance_forward`). */
  charges: ReadonlyArray<{ charge: string; fund: string | null; member: string; unit?: string | null; cents: number }>;
  /** Owners' opening credits. A null fund is Operating (unapplied credit is Operating's, G1). */
  credits: ReadonlyArray<{ member: string; fund?: string | null; cents: number }>;
  /** Mid-year start: the year's income and expense to date from the old books, signed (debit positive). */
  year_to_date?: ReadonlyArray<{ fund: string | null; account: AccountCode; cents: number }>;
  /** What each bank loan owed at the start. */
  loans?: ReadonlyArray<{ loan: string; fund: string | null; cents: number }>;
}

/**
 * L28 — the opening entry, `kind` `opening`, dated the books start date. Per
 * fund: Dr `1000` each bank's opening balance (its own fund), Dr `1100` each
 * open opening charge, Cr `2100` each opening credit, G3 lines for cash held in
 * another fund's bank, the year to date on a mid-year start, Cr `2300` what
 * each bank loan owed, and Cr `3000`
 * the remainder. Refused (throws, naming the fund) when a fund's
 * `opening_balance` is not its cash: bank lines plus due from less due to.
 */
export function postL28Opening(input: OpeningInput, ctx: LedgerContext): DraftEntry {
  const lines: DraftLine[] = [];
  for (const b of input.banks) lines.push(bankLine(b.bank, b.balance_cents, ctx));
  for (const h of input.held_for) lines.push(...crossFund(h.fund, bankFund(h.bank, ctx), h.cents));
  for (const c of input.charges)
    lines.push({ account: "1100", fund: fundOf(c.fund, ctx), amount_cents: c.cents, charge: c.charge, member: c.member, unit: c.unit ?? null });
  for (const c of input.credits) lines.push({ account: "2100", fund: fundOf(c.fund, ctx), amount_cents: -c.cents, member: c.member });
  for (const y of input.year_to_date ?? []) {
    if (!closesAtYearEnd(y.account) || y.account === "3100" || y.account === "3200")
      throw new Error(`L28: year to date carries income and expense accounts only, not ${y.account}`);
    lines.push({ account: y.account, fund: fundOf(y.fund, ctx), amount_cents: y.cents });
  }

  for (const l of input.loans ?? []) lines.push({ account: "2300", fund: fundOf(l.fund, ctx), amount_cents: -l.cents, loan: l.loan });

  const known = new Map(input.funds.map((f) => [f.id, f.opening_balance_cents]));
  const sums = new Map<string, number>();
  const cash = new Map<string, number>();
  for (const l of lines) {
    if (!known.has(l.fund)) throw new Error(`L28: fund ${l.fund} has lines but is not in the funds list`);
    sums.set(l.fund, (sums.get(l.fund) ?? 0) + l.amount_cents);
    if (l.account === "1000" || l.account === "1200" || l.account === "2200") cash.set(l.fund, (cash.get(l.fund) ?? 0) + l.amount_cents);
  }
  for (const [fund, opening] of known) {
    const c = cash.get(fund) ?? 0;
    if (c !== opening) throw new Error(`L28: fund ${fund}'s opening balance ${opening} is not its cash ${c}`);
  }
  for (const [fund, sum] of sums) lines.push({ account: "3000", fund, amount_cents: -sum });

  const collection = input.source_collection ?? "books_openings";
  return assertValidEntry(
    makeEntry(
      {
        rule: "L28",
        kind: "opening",
        source_collection: collection,
        source_id: input.id,
        source_key: sourceKey("L28", collection, input.id),
        entry_date: input.start_date,
      },
      lines,
    ),
  );
}

/** The asset or liability line an opening correction changes (L29). */
export interface OpeningCorrectionLine {
  fund: string | null;
  account: AccountCode;
  /** Signed, debit positive. */
  amount_cents: number;
  bank_account?: string | null;
  counter_fund?: string | null;
  charge?: string | null;
  member?: string | null;
  unit?: string | null;
}

/**
 * L29 — an opening balance is corrected later (an approved
 * `opening_adjustments` row). Dated the decision day (G8). The asset or
 * liability that changes, against `3000` in the same fund.
 */
export function postL29OpeningCorrection(
  adjustment: { id: string; decided_on: string; approval?: string | null },
  change: OpeningCorrectionLine,
  ctx: LedgerContext,
): DraftEntry {
  const type = accountOf(change.account).type;
  if (type !== "asset" && type !== "liability" && type !== "contra-asset")
    throw new Error(`L29 changes an asset or liability, not ${change.account}`);
  const fund = fundOf(change.fund, ctx);
  return assertValidEntry(
    makeEntry(
      {
        rule: "L29",
        source_collection: "opening_adjustments",
        source_id: adjustment.id,
        source_key: sourceKey("L29", "opening_adjustments", adjustment.id),
        entry_date: adjustment.decided_on,
        approval: adjustment.approval ?? null,
      },
      [
        { ...change, fund },
        { account: "3000", fund, amount_cents: -change.amount_cents },
      ],
    ),
  );
}

export interface AdjustingInput {
  /** The `money_approvals` row of kind `adjust` that approved it. */
  approval: string;
  date: string;
  /** The person who typed or loaded it. */
  author: string;
  /** `accountant` when the author holds the accountant set, else `board` (spec-month-close §5). */
  made_by: "accountant" | "board";
  lines: ReadonlyArray<{ fund: string | null } & Omit<DraftLine, "fund">>;
  memo?: string | null;
  reverse_next_year?: boolean;
}

/**
 * L33 — an adjusting entry, `kind` `adjusting`. Any account except `1000`,
 * `1050`, `1060`, `1100` and `2100`; sums to zero per fund; due to / due from
 * reciprocal. `source_collection`/`source_id` stay null (§2); the key is built
 * from the approval so a replay writes nothing.
 */
export function postL33Adjusting(input: AdjustingInput, ctx: LedgerContext): DraftEntry {
  for (const l of input.lines) {
    if (ADJUSTING_FORBIDDEN.includes(l.account)) throw new Error(`An adjusting entry may not use ${l.account}`);
  }
  return assertValidEntry(
    makeEntry(
      {
        rule: "L33",
        kind: "adjusting",
        source_collection: null,
        source_id: null,
        source_key: sourceKey("L33", "money_approvals", input.approval),
        entry_date: input.date,
        made_by: input.made_by,
        approval: input.approval,
        author: input.author,
        memo: input.memo ?? null,
        reverse_next_year: input.reverse_next_year ?? false,
      },
      input.lines.map((l) => ({ ...l, fund: fundOf(l.fund, ctx) })),
    ),
  );
}

/**
 * L34 — the year-end closing entry, `kind` `closing`, dated the fiscal year's
 * last day. Per fund: every income, contra-income and expense account, `3100`
 * and `3200` brought to zero against `3000`. `balances` are the accounts'
 * balances for the year by fund (signed, debit positive); other accounts are
 * ignored.
 *
 * Note for the writer: the year's last month is signed off before the year can
 * close (spec-month-close §6.1), and the §2 lock invariant admits only
 * `adjusting` entries there. See the report's spec gaps.
 */
export function postL34Closing(
  year: { id: string; year_end: string },
  balances: ReadonlyArray<{ fund: string; account: AccountCode; balance_cents: number }>,
): DraftEntry | null {
  const lines: DraftLine[] = [];
  const toFundBalance = new Map<string, number>();
  for (const b of balances) {
    if (!closesAtYearEnd(b.account) || !b.balance_cents) continue;
    lines.push({ account: b.account, fund: b.fund, amount_cents: -b.balance_cents });
    toFundBalance.set(b.fund, (toFundBalance.get(b.fund) ?? 0) + b.balance_cents);
  }
  if (!lines.length) return null;
  for (const [fund, cents] of toFundBalance) lines.push({ account: "3000", fund, amount_cents: cents });
  return assertValidEntry(
    makeEntry(
      {
        rule: "L34",
        kind: "closing",
        source_collection: null,
        source_id: null,
        source_key: sourceKey("L34", "ledger_years", year.id),
        entry_date: year.year_end,
      },
      lines,
    ),
  );
}

export interface UnpaidBill {
  /** One of the twelve expense category keys. */
  category: string;
  fund: string | null;
  amount_cents: number;
}

/**
 * L37 — unpaid bills at year end, entered by the board. One entry dated the
 * fiscal year's last day, `kind` `adjusting`, `made_by` `board`, marked to
 * reverse on the first day of next year. Per bill: Dr the category's expense
 * account, Cr `2000`, in the bill's fund.
 */
export function postL37UnpaidBills(
  input: { approval: string; year_end: string; author: string; bills: readonly UnpaidBill[] },
  ctx: LedgerContext,
): DraftEntry {
  const lines: DraftLine[] = input.bills.flatMap((b) => {
    const fund = fundOf(b.fund, ctx);
    return [
      { account: expenseAccountFor(b.category), fund, amount_cents: b.amount_cents },
      { account: "2000" as const, fund, amount_cents: -b.amount_cents },
    ];
  });
  return assertValidEntry(
    makeEntry(
      {
        rule: "L37",
        kind: "adjusting",
        source_collection: null,
        source_id: null,
        source_key: sourceKey("L37", "money_approvals", input.approval),
        entry_date: input.year_end,
        made_by: "board",
        approval: input.approval,
        author: input.author,
        reverse_next_year: true,
      },
      lines,
    ),
  );
}

/**
 * The reversal the year close writes for an adjusting entry marked to reverse
 * next year (L37, or an L33 so marked): G7, dated the next fiscal year's first
 * day (the day after the entry's year-end date).
 */
export function postNextYearReversal(adjusting: DraftEntry, n = 1, date?: string): DraftEntry {
  if (adjusting.kind !== "adjusting" || !adjusting.reverse_next_year) throw new Error("Only adjusting entries marked to reverse next year");
  return assertValidEntry(reverseEntry(adjusting, date ?? dayAfter(adjusting.entry_date), n));
}
