/**
 * When a vendor's contract can be stopped, and when it renews or ends
 * (docs/spec-contract-alerts.md). Pure: callers pass `today`.
 *
 * Notice days are counted back from the last day of the term, and the deadline
 * day still counts as in time. After a renewal nothing is rewritten: `endsOn`
 * stays as signed and the current term is worked out from it.
 */
import { parseDate, type CalendarDate } from "@internationalized/date";

export const RENEWALS = ["unknown", "ends", "renews"] as const;
export type Renewal = (typeof RENEWALS)[number];
export const RENEWAL_LABELS: Record<Renewal, string> = { unknown: "Not known", ends: "It ends", renews: "It renews by itself" };
export const isRenewal = (v: unknown): v is Renewal => (RENEWALS as readonly unknown[]).includes(v);

/** What was decided for one term: keep it, notice was given, or (one that does not renew) dealt with. */
export const HANDLED_AS = ["kept", "notice", "done"] as const;
export type HandledAs = (typeof HANDLED_AS)[number];
export const isHandledAs = (v: unknown): v is HandledAs => (HANDLED_AS as readonly unknown[]).includes(v);

/** The first warning comes this long before notice can first be given. */
export const SOON_DAYS = 30;
/** With no first day to give notice on file, notice counts as open this long before the deadline. */
export const OPEN_DAYS = 60;
/** The `closing` lead when the community has not chosen one. */
export const CLOSING_DAYS = 14;
/** A missed deadline is told for a week. */
export const MISSED_SPAN_DAYS = 7;
/** One that only ends, or whose notice days are not on file. */
export const ENDS_DAYS = 60;
/** Renewing for less than this is month to month: only the signed term is watched. */
export const SHORT_RENEWAL_MONTHS = 6;

export interface ContractTerms {
  endsOn: string | null;
  renewal: Renewal;
  renewsMonths: number | null;
  noticeByDays: number | null;
  noticeFromDays: number | null;
  handledTerm: string | null;
  handledAs: HandledAs | null;
}

export type ContractStage = "soon" | "opens" | "closing" | "missed" | "ends";

export interface ContractState {
  /** The last day of the current term (YYYY-MM-DD). */
  termEnds: string;
  /** It carries on by itself after that day. */
  renews: boolean;
  /** The last day of the next term, when it renews and the length is on file. */
  nextEnds: string | null;
  /** The first day notice can be given; null when none is on file. */
  noticeFrom: string | null;
  /** The last day notice can be given; null when none is on file. */
  noticeBy: string | null;
  deadlinePassed: boolean;
  /** What was decided for this term. */
  handled: HandledAs | null;
  /** The alert due today; null once handled, or between windows. */
  stage: ContractStage | null;
  /** Close enough to the date that someone may say what was decided. */
  decide: boolean;
}

const dateOf = (v: string | null | undefined): CalendarDate | null => {
  if (!v) return null;
  try {
    return parseDate(String(v).slice(0, 10));
  } catch {
    return null;
  }
};
const whole = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

/** Where a contract stands on `today` (YYYY-MM-DD); null without an end date, or once it is over. */
export function contractState(c: ContractTerms, today: string, closingDays = CLOSING_DAYS): ContractState | null {
  const signed = dateOf(c.endsOn);
  const now = dateOf(today);
  if (!signed || !now) return null;
  const months = whole(c.renewsMonths) || null;
  const handledTerm = dateOf(c.handledTerm);
  const stopped = c.handledAs === "notice" && handledTerm ? handledTerm : null;

  let term = signed;
  let renewed = 0;
  // Counted from the signed date each time, so January 31 does not drift.
  while (c.renewal === "renews" && months && term.compare(now) < 0 && !(stopped && term.compare(stopped) >= 0) && renewed < 1200) {
    renewed++;
    term = signed.add({ months: months * renewed });
  }
  if (term.compare(now) < 0) return null;

  const handled = handledTerm && handledTerm.compare(term) === 0 ? c.handledAs : null;
  const renews = c.renewal === "renews" && handled !== "notice";
  const by = c.renewal === "renews" ? whole(c.noticeByDays) : null;
  const from = by === null ? null : whole(c.noticeFromDays);
  const noticeBy = by === null ? null : term.subtract({ days: by });
  const noticeFrom = from === null || from < by! ? null : term.subtract({ days: from });
  const opens = noticeBy ? (noticeFrom ?? noticeBy.subtract({ days: OPEN_DAYS })) : null;
  const soon = opens?.subtract({ days: SOON_DAYS }) ?? null;
  const on = (d: CalendarDate) => now.compare(d) >= 0;
  const lastDays = on(term.subtract({ days: ENDS_DAYS }));

  let stage: ContractStage | null = null;
  const monthToMonth = renewed > 0 && !!months && months < SHORT_RENEWAL_MONTHS;
  if (!handled && !monthToMonth) {
    if (noticeBy && opens && soon) {
      if (now.compare(noticeBy) > 0) stage = now.compare(noticeBy.add({ days: MISSED_SPAN_DAYS })) <= 0 ? "missed" : null;
      else if (on(opens)) stage = on(noticeBy.subtract({ days: closingDays })) ? "closing" : "opens";
      else if (on(soon)) stage = "soon";
    } else if (lastDays) stage = "ends";
  }
  return {
    termEnds: term.toString(),
    renews,
    nextEnds: renews && months ? signed.add({ months: months * (renewed + 1) }).toString() : null,
    noticeFrom: noticeFrom?.toString() ?? null,
    noticeBy: noticeBy?.toString() ?? null,
    deadlinePassed: !!noticeBy && now.compare(noticeBy) > 0,
    handled,
    stage,
    decide: !handled && !monthToMonth && (soon ? on(soon) : lastDays),
  };
}

/** "January 18, 2027": these dates are months away, so the year is said. */
export function fullDay(day: string): string {
  return new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** One plain sentence or two on where the contract stands, for the vendor page and the home card. */
export function contractLine(s: ContractState, renewal: Renewal): string {
  const end = fullDay(s.termEnds);
  if (s.handled === "notice") return `Notice was given. It ends ${end}.`;
  if (renewal === "ends") return `Ends ${end}.`;
  if (renewal === "unknown") return `Ends ${end}. Whether it renews by itself is not on file.`;
  const renews = `Renews by itself after ${end}${s.nextEnds ? `, until ${fullDay(s.nextEnds)}` : ""}.`;
  if (!s.noticeBy) return `${renews} The days to give notice are not on file.`;
  if (s.handled) return renews;
  if (s.deadlinePassed) return `${renews} The last day to give notice was ${fullDay(s.noticeBy)}.`;
  return `${renews} To stop it, give notice ${s.noticeFrom ? `from ${fullDay(s.noticeFrom)} to ${fullDay(s.noticeBy)}` : `by ${fullDay(s.noticeBy)}`}.`;
}

/** What the form sends, checked; or the reason it cannot be saved. */
export function checkTerms(t: Pick<ContractTerms, "endsOn" | "renewal" | "renewsMonths" | "noticeByDays" | "noticeFromDays">): string | null {
  if (t.renewal !== "renews") return null;
  if (!t.endsOn) return "Enter the day it ends, so the renewal can be worked out.";
  if (!t.renewsMonths || t.renewsMonths > 120) return "Say how many months it renews for.";
  if (t.noticeFromDays !== null && t.noticeByDays === null) return "Enter the last day to give notice.";
  if (t.noticeByDays !== null && t.noticeFromDays !== null && t.noticeFromDays < t.noticeByDays) return "The first day to give notice is more days before the end than the last day.";
  // A longer notice than the renewal would put the deadline in the term before.
  if (Math.max(t.noticeByDays ?? 0, t.noticeFromDays ?? 0) >= t.renewsMonths * 30) return "The notice days are longer than the renewal. Check both.";
  return null;
}

/** Is the vendor's own end date this contract's, as signed or in its current term? Then one reminder is enough. */
export const sameEnd = (vendorEnds: string | null, c: Pick<ContractTerms, "endsOn">, s: ContractState | null): boolean =>
  !!vendorEnds && (vendorEnds === c.endsOn?.slice(0, 10) || vendorEnds === s?.termEnds);
