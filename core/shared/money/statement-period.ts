/** The period a statement covers (docs/spec-payments-desk.md §5.5, D-77). Pure. */
import { formatCalendarDay } from "../calendar-day";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface StatementPeriod {
  from: string;
  to: string;
  /** Printed under the statement when the period began before the community's start date. */
  note: string | null;
}

/** The asked period, or why it can't be drawn. A period that starts before the books do is read from the start. */
export function statementPeriod(from: unknown, to: unknown, booksStart?: string | null): StatementPeriod | { error: string } {
  const f = String(from ?? "");
  const t = String(to ?? "");
  if (!DAY.test(f) || !DAY.test(t) || Number.isNaN(Date.parse(f)) || Number.isNaN(Date.parse(t))) return { error: "Pick the first and last day." };
  if (f > t) return { error: "The first day is after the last." };
  const start = booksStart ? String(booksStart).slice(0, 10) : "";
  if (start && t < start) return { error: `Your books in HOA Connect start ${formatCalendarDay(start)}.` };
  if (start && f < start) return { from: start, to: t, note: accountStartsLine(start) };
  return { from: f, to: t, note: null };
}

const accountStartsLine = (start: string) => `Your account in HOA Connect starts ${formatCalendarDay(start)}.`;

/**
 * An owner's statement or My account once the community has started: a period
 * from before the start date is read from it, and says so (D-77). Before the
 * start date arrives nothing is cut.
 */
export function fromStart(from: string, to: string, booksStart: string | null | undefined, today: string): StatementPeriod {
  const start = booksStart ? String(booksStart).slice(0, 10) : "";
  if (!start || start > today || from >= start) return { from, to, note: null };
  return { from: start, to: to < start ? start : to, note: accountStartsLine(start) };
}
