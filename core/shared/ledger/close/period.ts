/**
 * A month's state: open → checked → signed off (docs/spec-month-close.md §3; package C.2). Pure.
 *
 * Each function answers "may this person do this now?" with `{ ok: true }` or
 * a refusal in plain words (no accounting words: the screens show them as
 * they are). The server (core/server/utils/month-close.ts) reads the rows,
 * asks here, then writes.
 *
 * - Checked (§3.1): the checker holds "check a month"; every bank account
 *   agrees; the books check R-L1 to R-L9 passes; the month is over; the month
 *   before is signed off (months close in order; the first month is the books
 *   start month).
 * - Signed off (§3.1): the signer holds "sign off a month" and is not the
 *   checker, whatever grants they hold. When only two people hold the check
 *   and sign-off grants between them, the signer must be an officer or board
 *   member. A signer who recorded or paid an expense that month is warned, not
 *   stopped.
 * - A checked month that takes a new entry goes back to open (§3.1).
 * - Reopening (§3.3): two people holding "sign off a month", one asks with a
 *   reason, a different one agrees, at least one of them an officer or board
 *   member, only while the fiscal year is open; every later signed-off (or
 *   checked) month reopens with it.
 */
import type { OversightGrantName } from "./grants";
import { canDo } from "./grants";
import { monthName, prevPeriod, lastDayOf } from "./months";

export type PeriodState = "open" | "checked" | "signed_off";

export interface ReopenRecord {
  asked_by: string;
  asked_at: string;
  reason: string;
  agreed_by?: string | null;
  agreed_at?: string | null;
  /** The months this reopening opened again (set when agreed). */
  periods?: string[];
}

export interface PeriodRow {
  period: string;
  state?: PeriodState | null;
  checked_by?: string | null;
  signed_by?: string | null;
  reopened?: ReopenRecord[] | null;
}

/** The person acting: their user id, their grants and whether they sit on the board. */
export interface CloseActor {
  userId: string;
  grants: ReadonlySet<OversightGrantName>;
  officerOrBoard: boolean;
}

/** `forbidden` when the person lacks the grant (a 403), else the month is not ready (a 409). */
export type Answer = { ok: true; warning?: string } | { ok: false; message: string; forbidden?: boolean };

const no = (message: string): Answer => ({ ok: false, message });
const notYours = (message: string): Answer => ({ ok: false, message, forbidden: true });
const stateOf = (rows: readonly PeriodRow[], period: string): PeriodState => (rows.find((r) => r.period === period)?.state as PeriodState | undefined) ?? "open";

/** Words the refusals never use (spec §4: no accounting words). */
export const ACCOUNTING_WORDS = /\b(debit|credit|journal|reconcil\w*|ledger)\b/i;

export interface CheckInput {
  period: string;
  periods: readonly PeriodRow[];
  /** `YYYY-MM` of the books start; the first month that can be checked. */
  booksStart: string;
  /** The community's local today, `YYYY-MM-DD`. */
  today: string;
  /** Every bank account agrees (a community with no account counts as agreeing, §2.3). */
  bankAgrees: boolean;
  toLookAtCount: number;
  /** The books check results; R-L1 to R-L9 and R-L11 must pass. */
  booksCheck: ReadonlyArray<{ rule: string; ok: boolean; title?: string }>;
  actor: CloseActor;
  /** The fiscal year the month falls in is closed. */
  yearClosed?: boolean;
}

const CHECKED_RULES = new Set(["R-L1", "R-L2", "R-L3", "R-L4", "R-L5", "R-L6", "R-L7", "R-L8", "R-L9", "R-L11"]);

export function canCheck(input: CheckInput): Answer {
  const { period, actor } = input;
  const name = monthName(period);
  if (!canDo(actor.grants, "month_check")) return notYours("You can't mark a month checked. Ask the board to give you \"Check a month\".");
  if (input.yearClosed) return no(`${name} is in a year that is already closed.`);
  const state = stateOf(input.periods, period);
  if (state === "checked") return no(`${name} is already checked. It is waiting for a second person to sign it off.`);
  if (state === "signed_off") return no(`${name} is already signed off.`);
  if (period < input.booksStart) return no(`${name} is before the books start here.`);
  if (lastDayOf(period) >= input.today) return no(`${name} isn't over yet. Check it once the month has ended.`);
  if (period > input.booksStart) {
    const prev = prevPeriod(period);
    if (stateOf(input.periods, prev) !== "signed_off") return no(`${monthName(prev)} has to be signed off first. Months are closed in order.`);
  }
  if (!input.bankAgrees) {
    const n = input.toLookAtCount;
    return no(n > 0 ? `${name} doesn't agree with the bank yet: ${n} ${n === 1 ? "thing" : "things"} to look at.` : `${name} doesn't agree with the bank yet.`);
  }
  const failing = input.booksCheck.filter((r) => CHECKED_RULES.has(r.rule) && !r.ok);
  if (failing.length) return no(`The books don't add up yet (${failing.map((r) => r.rule).join(", ")}). Fix that first, then check ${name}.`);
  return { ok: true };
}

export interface SignOffInput {
  period: string;
  periods: readonly PeriodRow[];
  booksStart: string;
  actor: CloseActor;
  /** How many different people hold "check a month" or "sign off a month" between them. */
  holdersOfCheckOrSignOff: number;
  /** The signer recorded or paid an expense dated in the month. */
  signerSpentThisMonth?: boolean;
  yearClosed?: boolean;
}

export function canSignOff(input: SignOffInput): Answer {
  const { period, actor } = input;
  const name = monthName(period);
  if (!canDo(actor.grants, "month_signoff")) return notYours("You can't sign off a month. Ask the board to give you \"Sign off a month\".");
  if (input.yearClosed) return no(`${name} is in a year that is already closed.`);
  const row = input.periods.find((r) => r.period === period);
  const state = (row?.state as PeriodState | undefined) ?? "open";
  if (state === "signed_off") return no(`${name} is already signed off.`);
  if (state !== "checked") return no(`${name} has to be checked before it can be signed off.`);
  if (row?.checked_by && row.checked_by === actor.userId) return no(`You checked ${name}, so a second person has to sign it off.`);
  if (period > input.booksStart && stateOf(input.periods, prevPeriod(period)) !== "signed_off")
    return no(`${monthName(prevPeriod(period))} has to be signed off first. Months are closed in order.`);
  if (input.holdersOfCheckOrSignOff <= 2 && !actor.officerOrBoard)
    return no(`Only two people can check and sign off months here, so ${name} must be signed off by a board member.`);
  if (input.signerSpentThisMonth)
    return { ok: true, warning: `You recorded or paid an expense in ${name}. It is better when someone who didn't pay the bills signs the month off.` };
  return { ok: true };
}

/** The reopening still waiting for a second person, if any. */
export function pendingReopen(row: PeriodRow | undefined): ReopenRecord | null {
  const last = row?.reopened?.length ? row.reopened[row.reopened.length - 1]! : null;
  return last && !last.agreed_at ? last : null;
}

export interface AskReopenInput {
  period: string;
  periods: readonly PeriodRow[];
  actor: CloseActor;
  reason: string;
  yearClosed: boolean;
}

export function canAskReopen(input: AskReopenInput): Answer {
  const name = monthName(input.period);
  if (!canDo(input.actor.grants, "month_signoff")) return notYours("Only someone who can sign off months can ask to reopen one.");
  if (input.yearClosed) return no(`${name}'s year is closed, so ${name} can't be reopened. Record the change now; it will name ${name} as the month it corrects.`);
  const row = input.periods.find((r) => r.period === input.period);
  if (row?.state !== "signed_off") return no(`${name} isn't signed off, so there is nothing to reopen.`);
  if (pendingReopen(row)) return no(`Someone has already asked to reopen ${name}. A second person needs to agree.`);
  if (!input.reason.trim()) return no(`Say why ${name} needs to be reopened.`);
  return { ok: true };
}

export interface AgreeReopenInput {
  period: string;
  periods: readonly PeriodRow[];
  actor: CloseActor;
  /** Whether the person who asked is an officer or board member (read now). */
  askerOfficerOrBoard: boolean;
  yearClosed: boolean;
}

export function canAgreeReopen(input: AgreeReopenInput): Answer {
  const name = monthName(input.period);
  if (!canDo(input.actor.grants, "month_signoff")) return notYours("Only someone who can sign off months can agree to reopen one.");
  if (input.yearClosed) return no(`${name}'s year is closed, so ${name} can't be reopened. Record the change now; it will name ${name} as the month it corrects.`);
  const row = input.periods.find((r) => r.period === input.period);
  if (row?.state !== "signed_off") return no(`${name} isn't signed off, so there is nothing to reopen.`);
  const ask = pendingReopen(row);
  if (!ask) return no(`Nobody has asked to reopen ${name} yet.`);
  if (ask.asked_by === input.actor.userId) return no(`You asked to reopen ${name}, so a second person has to agree.`);
  if (!input.askerOfficerOrBoard && !input.actor.officerOrBoard) return no(`A board member has to ask for or agree to reopening ${name}.`);
  return { ok: true };
}

/** The months a reopening opens: this one and every later month that is signed off or checked. */
export function monthsToReopen(periods: readonly PeriodRow[], period: string): string[] {
  return periods
    .filter((r) => r.period >= period && (r.state === "signed_off" || r.state === "checked"))
    .map((r) => r.period)
    .sort();
}

/** Checked months that a new entry landed in: they go back to open (§3.1). */
export function backToOpen(periods: readonly PeriodRow[], writtenPeriods: Iterable<string>): string[] {
  const written = new Set(writtenPeriods);
  return periods.filter((r) => r.state === "checked" && written.has(r.period)).map((r) => r.period).sort();
}

/** The note left for the checker when a checked month goes back to open. */
export const backToOpenNote = (period: string) =>
  `Something new was recorded in ${monthName(period)} after it was checked, so it needs checking again.`;
