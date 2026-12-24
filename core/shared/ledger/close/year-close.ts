/**
 * Closing the year (docs/spec-month-close.md §6.1; package C.3; rules L34 and the next-year reversals). Pure.
 *
 * Allowed when all twelve months are signed off and no adjusting entry waits for approval. Closing writes the
 * closing entry (L34), the reversals of adjustments marked "reverse on the first day of next year", and sets the
 * year closed. After it the year's trial balance carries only balance-sheet accounts.
 */
import { fiscalYearOf } from "../../finance/reports";
import { accountOf, isAccountCode, type AccountCode } from "../chart";
import { postL34Closing, postNextYearReversal } from "../books/rules-books";
import { dayAfter, makeEntry, type DraftEntry, type DraftLine } from "../books/draft";
import { trialBalance, type TbLine } from "../books/trial-balance";
import { communityKind, revenueFor, revenueMeasureOf, ruleInEffect, tierForRevenue, type JurisdictionRuleRow } from "../rules/jurisdiction";

export interface YearBounds {
  id: string;
  fiscal_year: number;
  starts_on: string;
  ends_on: string;
}

/** The twelve `YYYY-MM` periods of a fiscal year. */
export function periodsOfYear(year: Pick<YearBounds, "starts_on">): string[] {
  const [y, m] = year.starts_on.split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const t = (m! - 1 + i);
    return `${y! + Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
  });
}

/** The fiscal years (named by the year they end in) from the one holding `firstPeriod` (`YYYY-MM`) up to `current`, oldest first. */
export function fiscalYearsCovered(periods: string[], current: number, startMonth: number): number[] {
  const mine = periods.filter((p) => /^\d{4}-\d{2}$/.test(p)).map((p) => fiscalYearOf(`${p}-01`, startMonth));
  const first = Math.min(current, ...mine);
  const last = Math.max(current, ...mine);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** The year picker: every fiscal year listed, newest first, always with this one and the one before. Each carries a day inside it (today for this year, else the middle of its last month). */
export function yearPickerChoices(input: { years: number[]; today: string; startMonth: number }): Array<{ year: number; value: string; label: string }> {
  const start = input.startMonth >= 1 && input.startMonth <= 12 ? input.startMonth : 1;
  const thisYear = fiscalYearOf(input.today, start);
  const all = new Set([thisYear, thisYear - 1, ...input.years]);
  const endMonth = start === 1 ? 12 : start - 1;
  return [...all].sort((a, b) => b - a).map((y) => ({ year: y, value: y === thisYear ? input.today : `${y}-${String(endMonth).padStart(2, "0")}-15`, label: y === thisYear ? `${y} (this year)` : String(y) }));
}

export interface CloseReadiness {
  ok: boolean;
  /** Plain words, one per thing in the way. */
  problems: string[];
}

export function yearCloseReadiness(input: {
  year: YearBounds;
  signedOff: ReadonlySet<string>;
  pendingAdjustments: number;
  /** Unpaid bills answered (none or entered), or an accountant has the step. */
  unpaidBills: "none" | "entered" | "left_to_accountant" | "not_answered";
  alreadyClosed: boolean;
}): CloseReadiness {
  const problems: string[] = [];
  if (input.alreadyClosed) problems.push("This year is already closed.");
  const open = periodsOfYear(input.year).filter((p) => !input.signedOff.has(p));
  if (open.length) problems.push(`${open.length === 1 ? "A month is" : `${open.length} months are`} not signed off yet.`);
  if (input.pendingAdjustments) problems.push(`${input.pendingAdjustments === 1 ? "A year-end adjustment is" : `${input.pendingAdjustments} year-end adjustments are`} waiting for approval.`);
  if (input.unpaidBills === "not_answered") problems.push("Answer the unpaid-bills question first, or leave it to your accountant.");
  return { ok: problems.length === 0, problems };
}

/** One stored line with its entry's kind, for a year's balances. */
export interface YearLine extends TbLine {
  kind: string;
  date: string;
}

/** The year's balances by fund and account, before closing (closing entries are left out). */
export function yearBalances(lines: readonly YearLine[], year: Pick<YearBounds, "starts_on" | "ends_on">): Array<{ fund: string; account: AccountCode; balance_cents: number }> {
  const sums = new Map<string, number>();
  for (const l of lines) {
    if (l.kind === "closing" || l.date < year.starts_on || l.date > year.ends_on || !isAccountCode(l.account)) continue;
    const k = `${l.fund}\u0000${l.account}`;
    sums.set(k, (sums.get(k) ?? 0) + l.amount_cents);
  }
  return [...sums].map(([k, balance_cents]) => {
    const [fund, account] = k.split("\u0000") as [string, AccountCode];
    return { fund, account, balance_cents };
  });
}

/** A stored adjusting entry marked to reverse next year, as the year close reads it. */
export interface ReversibleAdjustment {
  source_key: string;
  rule: "L33" | "L37";
  entry_date: string;
  made_by: "accountant" | "board";
  approval?: string | null;
  author?: string | null;
  lines: DraftLine[];
}

export interface YearClosePlan {
  closing: DraftEntry | null;
  reversals: DraftEntry[];
}

/**
 * What closing writes. `reversible` are the year's approved adjustments marked "reverse on the first day of next
 * year"; their reversals are dated the next year's first day (the day after the year's last).
 */
export function planYearClose(input: { year: YearBounds; lines: readonly YearLine[]; reversible: readonly ReversibleAdjustment[] }): YearClosePlan {
  const closing = postL34Closing({ id: input.year.id, year_end: input.year.ends_on }, yearBalances(input.lines, input.year));
  const reversals = input.reversible.map((a) =>
    postNextYearReversal(
      makeEntry(
        { rule: a.rule, kind: "adjusting", source_collection: null, source_id: null, source_key: a.source_key, entry_date: a.entry_date, made_by: a.made_by, approval: a.approval ?? null, author: a.author ?? null, reverse_next_year: true },
        a.lines,
      ),
      1,
      // First day of the next fiscal year, whatever day in the year the entry is dated (an entry dated 11-30 must not reverse in December).
      dayAfter(input.year.ends_on),
    ),
  );
  return { closing, reversals };
}

/** The year's trial balance after closing: only balance-sheet accounts may carry a balance. */
export function balanceSheetOnly(lines: readonly TbLine[]): { ok: boolean; offenders: Array<{ fund: string; account: string; cents: number }> } {
  const tb = trialBalance(lines);
  const offenders: Array<{ fund: string; account: string; cents: number }> = [];
  for (const [fund, accounts] of tb.byFund) {
    for (const [account, cents] of accounts) {
      if (!cents) continue;
      const t = isAccountCode(account) ? accountOf(account).type : "unknown";
      const keeps = t === "asset" || t === "contra-asset" || t === "liability" || (t === "fund balance" && account === "3000");
      if (!keeps) offenders.push({ fund, account, cents });
    }
  }
  return { ok: offenders.length === 0, offenders };
}

/**
 * What the close records of the tier (spec-month-close §8, §6.2): the `report_tiers` row used, the tier's code and
 * the revenue that set it, all read from the jurisdiction rules in effect on the year's last day. Nulls when no row
 * covers the community (the pack then says "No reporting rules for this state yet").
 */
export function tierRecordFor(input: {
  rows: readonly JurisdictionRuleRow[];
  governingLaw: string | null | undefined;
  yearEnd: string;
  /** The year's lines, closing entry left out. */
  lines: ReadonlyArray<{ account: string; amount_cents: number }>;
  parcels?: number | null;
}): { tier_rule: string | null; tier: string | null; revenue_cents: number | null } {
  const ck = communityKind(input.governingLaw);
  if (!ck) return { tier_rule: null, tier: null, revenue_cents: null };
  const find = (rule: string) => ruleInEffect(input.rows, { jurisdiction: ck.jurisdiction, kind: ck.kind, rule, on: input.yearEnd });
  const tierRule = find("report_tiers");
  const measure = revenueMeasureOf(find("revenue_measure"));
  const revenue = measure ? revenueFor(input.lines, measure) : null;
  const tier = tierRule && revenue != null ? tierForRevenue(tierRule, revenue, { parcelOverride: find("parcel_override"), parcels: input.parcels }) : null;
  return { tier_rule: tier ? (tierRule?.id ?? null) : null, tier: tier?.code ?? null, revenue_cents: revenue };
}

/**
 * Closing a year takes two people (S16 call): one marks it ready for review, a different one closes it, and at
 * least one of the two sits on the board, as for reopening a month. Null when this person may close.
 */
export function yearCloseRefusal(input: {
  /** Who marked the year ready, null when nobody has. */
  ask: { userId: string; officerOrBoard: boolean } | null;
  closer: { userId: string; officerOrBoard: boolean };
}): string | null {
  if (!input.ask) return "Someone has to mark the year ready for review first. A second person then closes it.";
  if (input.ask.userId === input.closer.userId) return "You marked this year ready for review, so a second person has to close it.";
  if (!input.ask.officerOrBoard && !input.closer.officerOrBoard) return "A board member has to mark the year ready or close it.";
  return null;
}

/**
 * What the reviewer saw when the year was marked ready: every year-end entry (id and state) and the unpaid-bills
 * answer. If this differs when the year is closed, something changed after the review and the mark lapses.
 */
export function readyFingerprint(entries: ReadonlyArray<{ id: string; state: string }>, unpaidBills: string): string {
  return [unpaidBills, ...entries.map((e) => `${e.id}:${e.state}`).sort()].join("|");
}
