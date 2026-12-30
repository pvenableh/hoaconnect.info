/**
 * Split an owner's payment into fund lines from the past rates
 * (docs/spec-past-books.md §6.2, plan §2.2a and §2.4a). Pure, in cents. The
 * split is arithmetic: a person confirms it (one row, or many through
 * `lines/bulk`).
 *
 *   0. A payment of exactly an assessment's amount, or that plus a month's
 *      dues, covers the assessment first, even one billed up to six months
 *      after it arrived (§6.4).
 *   1. Months it covers: months typed (or read from a memo) first; else an
 *      amount equal to next month's open amount and not this month's goes to
 *      next month; else the open months up to the month it arrived, oldest
 *      first, then the next unpaid months.
 *   2. Within a month, the community's apply order: by due date, then dues
 *      before an assessment (`due_date_only` keeps the rates' order). Each
 *      owed line is paid in full before the next.
 *   3. Short: the last line taken gets the rest.
 *   4. Over: on to the next months in order; months on or after the start are
 *      one `paid_ahead` line; what is left after every month the table holds
 *      is `unexplained`, "Not explained yet".
 *   5. Every month is owed at its own rate: the split follows the month, never
 *      the day the money arrived.
 *   6. Each line is a whole owed amount or the remainder. The only rounding is
 *      `fundShares`, inside the owed table.
 */
import type { ApplyOrder } from "../funds/allocate";
import type { LineDraft } from "./row-lines";
import { AHEAD_MONTHS } from "./past-charges";
import { addMonths, type OwedLine, type OwedMonth, type RateStream } from "./past-rates";

/** Money already confirmed for a home's month; `stream` null when the line names none. */
export interface PaidLine {
  month: string;
  stream: RateStream | null;
  fundId: string | null;
  cents: number;
}

export interface SplitPayment {
  amountCents: number;
  /** YYYY-MM-DD, the day it arrived. */
  date: string;
  unitId: string;
  /** YYYY-MM months typed by a person or read from a memo. */
  months?: readonly string[] | null;
}

export interface SplitInput {
  payment: SplitPayment;
  /** This home's months from `owedTable`, oldest first; months on or after the start are paid ahead. */
  owed: readonly OwedMonth[];
  /** This home's confirmed lines so far (the row being split left out). */
  paid: readonly PaidLine[];
  applyOrder: ApplyOrder;
  /** The books' start, YYYY-MM-DD. */
  startDate: string;
}

export interface SplitResult {
  lines: LineDraft[];
  why: string[];
  /** What each owed line took, for the next payment of the same home. */
  taken: PaidLine[];
}

const STREAM_RANK: Record<RateStream, number> = { dues: 0, assessment: 1 };
export const STREAM_CATEGORY: Record<RateStream, "dues" | "assessment"> = { dues: "dues", assessment: "assessment" };
export const streamOfCategory = (category: string | null | undefined): RateStream | null =>
  category === "dues" ? "dues" : category === "assessment" ? "assessment" : null;

const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthWord = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const STREAM_WORD: Record<RateStream, string> = { dues: "dues", assessment: "assessment" };

/** A month's owed lines in the community's apply order. */
export function inApplyOrder(lines: readonly OwedLine[], order: ApplyOrder): OwedLine[] {
  return lines
    .map((l, at) => ({ l, at }))
    .sort((a, b) => a.l.due.localeCompare(b.l.due) || (order === "due_date_only" ? 0 : STREAM_RANK[a.l.stream] - STREAM_RANK[b.l.stream]) || a.at - b.at)
    .map(({ l }) => l);
}

interface Open {
  month: string;
  lines: Array<{ line: OwedLine; left: number }>;
}

/** Each month's lines with what is still open after `paid`: the same stream and fund first, then in apply order. */
function openMonths(owed: readonly OwedMonth[], paid: readonly PaidLine[], order: ApplyOrder): Open[] {
  return owed.map((m) => {
    const lines = inApplyOrder(m.lines, order).map((line) => ({ line, left: line.cents }));
    const mine = paid.filter((p) => p.month === m.month && p.cents > 0);
    const spare: number[] = [];
    for (const p of mine) {
      let rest = p.cents;
      for (const l of lines) {
        if (!rest) break;
        if (p.stream == null || l.line.stream !== p.stream || l.line.fundId !== p.fundId) continue;
        const take = Math.min(l.left, rest);
        l.left -= take;
        rest -= take;
      }
      if (rest) spare.push(rest);
    }
    for (let rest of spare) {
      for (const l of lines) {
        if (!rest) break;
        const take = Math.min(l.left, rest);
        l.left -= take;
        rest -= take;
      }
    }
    return { month: m.month, lines };
  });
}

const openOf = (m: Open | undefined) => (m ? m.lines.reduce((s, l) => s + l.left, 0) : 0);

/** The months to fill, in order (rule 1), and why. */
function monthOrder(open: readonly Open[], payment: SplitPayment): { months: string[]; why: string | null; typed: boolean } {
  const all = open.map((m) => m.month);
  const typed = [...new Set((payment.months ?? []).filter((m) => all.includes(m)))].sort();
  if (typed.length) {
    const last = typed.at(-1)!;
    return { months: [...typed, ...all.filter((m) => m > last)], why: `For ${typed.map(monthWord).join(", ")}, as typed.`, typed: true };
  }
  const arrived = payment.date.slice(0, 7);
  const next = addMonths(arrived, 1);
  const nextOpen = openOf(open.find((m) => m.month === next));
  const thisOpen = openOf(open.find((m) => m.month === arrived));
  if (nextOpen > 0 && payment.amountCents === nextOpen && payment.amountCents !== thisOpen) {
    return {
      months: all.filter((m) => m >= next),
      why: `${money(payment.amountCents)} is ${monthWord(next)}'s amount, not ${monthWord(arrived)}'s, so it is for ${monthWord(next)}.`,
      typed: false,
    };
  }
  const due = open.filter((m) => m.month <= arrived && openOf(m) > 0).map((m) => m.month);
  return { months: [...due, ...all.filter((m) => m > arrived)], why: null, typed: false };
}

/**
 * The open lines a payment of exactly an assessment's amount covers first
 * (§6.4): the earliest open one-time assessment billed by six months after it arrived,
 * alone or with a month's dues. Null when the amount is also one month's dues:
 * then the usual order stands. An assessment billed month after month follows
 * the usual order too: paying a month is paying its dues and assessment.
 */
function assessmentFirst(open: readonly Open[], payment: SplitPayment): { lines: Array<{ month: string; line: OwedLine; left: number }>; title: string } | null {
  const arrived = payment.date.slice(0, 7);
  const all = open.flatMap((m) => m.lines.map((l) => ({ month: m.month, l })));
  const bills = new Map<string, { month: string; stream: RateStream; lines: typeof all[number]["l"][] }>();
  for (const { month, l } of all) {
    const key = `${month}|${l.line.stream === "dues" ? "dues" : (l.line.rateId ?? l.line.title)}`;
    const bill = bills.get(key) ?? { month, stream: l.line.stream, lines: [] };
    bill.lines.push(l);
    bills.set(key, bill);
  }
  const sum = (b: { lines: ReadonlyArray<{ left: number }> }) => b.lines.reduce((s, l) => s + l.left, 0);
  const amount = payment.amountCents;
  const list = [...bills.values()].filter((b) => sum(b) > 0);
  if (list.some((b) => b.stream === "dues" && sum(b) === amount)) return null;
  const horizon = addMonths(arrived, AHEAD_MONTHS);
  const billedIn = (rateId: string | null) => new Set(all.filter((x) => x.l.line.rateId === rateId).map((x) => x.month)).size;
  const assessments = list.filter((b) => b.stream === "assessment" && b.month <= horizon && billedIn(b.lines[0]!.line.rateId) === 1);
  const dues = list.filter((b) => b.stream === "dues");
  const take = (...picked: typeof list) => ({
    lines: picked.flatMap((b) => b.lines.filter((l) => l.left).map((l) => ({ month: b.month, line: l.line, left: l.left }))),
    title: picked[0]!.lines[0]!.line.title,
  });
  const exact = assessments.find((b) => sum(b) === amount);
  if (exact) return take(exact);
  for (const a of assessments) {
    const fit = dues.filter((d) => sum(d) === amount - sum(a));
    const month = fit.find((d) => d.month <= arrived) ?? fit[0];
    if (month) return take(a, month);
  }
  return null;
}

/**
 * The fund lines of one owner payment (§6.2). Lines are suggestions
 * (`suggested_from: split_rule`); months by rule, or by the person who typed
 * them.
 */
export function proposeFundSplit(input: SplitInput): SplitResult {
  const { payment, startDate } = input;
  const why: string[] = [];
  if (!(payment.amountCents > 0)) return { lines: [], why: ["Only money in is split."], taken: [] };
  const startMonth = startDate.slice(0, 7);
  const open = openMonths(input.owed, input.paid, input.applyOrder);
  const order = monthOrder(open, payment);
  if (order.why) why.push(order.why);
  const byMonth = new Map(open.map((m) => [m.month, m]));

  let left = payment.amountCents;
  const taken: Array<PaidLine & { stream: RateStream; short: number }> = [];
  const first = order.typed ? null : assessmentFirst(open, payment);
  if (first) {
    if (order.why) why.length = 0;
    why.push(`${money(payment.amountCents)} is the assessment "${first.title}"${first.lines.some((l) => l.line.stream === "dues") ? " and a month of dues" : ""}.`);
    for (const f of first.lines) {
      const l = byMonth.get(f.month)!.lines.find((x) => x.line === f.line)!;
      taken.push({ month: f.month, stream: l.line.stream, fundId: l.line.fundId, cents: f.left, short: 0 });
      left -= f.left;
      l.left = 0;
    }
  }
  for (const month of order.months) {
    if (!left) break;
    for (const l of byMonth.get(month)!.lines) {
      if (!left) break;
      if (!l.left) continue;
      const take = Math.min(l.left, left);
      taken.push({ month, stream: l.line.stream, fundId: l.line.fundId, cents: take, short: l.left - take });
      l.left -= take;
      left -= take;
    }
  }

  const base = { unitId: payment.unitId, suggestedFrom: "split_rule" as const, monthsBy: (order.typed ? "person" : "rule") as LineDraft["monthsBy"] };
  const lines: LineDraft[] = [];
  const owner = new Map<string, LineDraft>();
  const ahead: Array<{ month: string; cents: number }> = [];
  const add = (list: Array<{ month: string; cents: number }>, month: string, cents: number) => {
    const had = list.find((m) => m.month === month);
    if (had) had.cents += cents;
    else list.push({ month, cents });
  };
  for (const t of taken) {
    if (t.month >= startMonth) {
      add(ahead, t.month, t.cents);
      continue;
    }
    const key = `${t.fundId ?? ""}:${t.stream}`;
    if (!owner.has(key)) {
      const line: LineDraft = { ...base, amountCents: 0, kind: "owner_payment", fundId: t.fundId, category: STREAM_CATEGORY[t.stream], forMonths: [] };
      owner.set(key, line);
      lines.push(line);
    }
    const line = owner.get(key)!;
    line.amountCents += t.cents;
    add(line.forMonths!, t.month, t.cents);
  }

  // Why, month by month.
  const months = [...new Set(taken.map((t) => t.month))];
  for (const month of months) {
    const mine = taken.filter((t) => t.month === month);
    const parts = mine.map((t) => `${STREAM_WORD[t.stream]} ${money(t.cents)}`).join(", ");
    const short = mine.at(-1)!.short;
    why.push(`${monthWord(month)}${month >= startMonth ? " (paid ahead)" : ""}: ${parts}${short ? `; short ${money(short)}` : ""}.`);
  }
  if (ahead.length) {
    const cents = ahead.reduce((s, m) => s + m.cents, 0);
    lines.push({ ...base, amountCents: cents, kind: "paid_ahead", forMonths: ahead, suggestedReason: null });
  }
  if (left) {
    why.push(`Not explained yet: ${money(left)}.`);
    lines.push({ ...base, amountCents: left, kind: "unexplained", unitId: null, forMonths: null, monthsBy: null, note: `Not explained yet: ${money(left)}` });
  }
  if (!taken.length && !left) why.push("Nothing was owed.");
  const reason = why.join(" ");
  for (const l of lines) l.suggestedReason = reason.slice(0, 2000);
  for (const l of lines) if (l.forMonths) l.forMonths.sort((a, b) => a.month.localeCompare(b.month));
  return { lines, why, taken: taken.map(({ short: _s, ...t }) => t) };
}

export interface BulkPayment extends SplitPayment {
  rowId: string;
}

/**
 * Many payments at once (Split by Fund on a selection): by date, then row,
 * each home's earlier proposals counting as paid for the next one, so 40
 * payments of ten homes fill their months in order.
 */
export function proposeFundSplits(
  payments: readonly BulkPayment[],
  ctx: { owed: ReadonlyMap<string, readonly OwedMonth[]>; paid: ReadonlyMap<string, readonly PaidLine[]>; applyOrder: ApplyOrder; startDate: string },
): Map<string, SplitResult> {
  const paid = new Map<string, PaidLine[]>();
  const out = new Map<string, SplitResult>();
  const sorted = [...payments].sort((a, b) => a.date.localeCompare(b.date) || a.rowId.localeCompare(b.rowId));
  for (const p of sorted) {
    if (!paid.has(p.unitId)) paid.set(p.unitId, [...(ctx.paid.get(p.unitId) ?? [])]);
    const result = proposeFundSplit({ payment: p, owed: ctx.owed.get(p.unitId) ?? [], paid: paid.get(p.unitId)!, applyOrder: ctx.applyOrder, startDate: ctx.startDate });
    paid.get(p.unitId)!.push(...result.taken);
    out.set(p.rowId, result);
  }
  return out;
}

/** A home's confirmed owner lines as paid months (lines with no months pay nothing yet). */
export function paidLinesOf(lines: ReadonlyArray<{ kind: string; fundId: string | null; category: string | null; forMonths: ReadonlyArray<{ month: string; cents: number }> | null }>): PaidLine[] {
  return lines
    .filter((l) => (l.kind === "owner_payment" || l.kind === "paid_ahead") && l.forMonths?.length)
    .flatMap((l) => l.forMonths!.map((m) => ({ month: m.month, stream: l.kind === "paid_ahead" ? null : streamOfCategory(l.category), fundId: l.kind === "paid_ahead" ? null : l.fundId, cents: m.cents })));
}
