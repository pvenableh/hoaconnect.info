/**
 * The principal a year's payments carry, for the budget page's note
 * (docs/plan-loan-tracking.md D9): what was paid in it plus what is still due
 * in it. Early paydowns are left out. Pure; null when nothing is known.
 */
import { addDays, daysBetween } from "./days";
import { DUE_WINDOW_DAYS } from "./interest";
import { outlook } from "./payoff";
import type { LoanTerms } from "./types";

export function principalInYear(input: {
  from: string;
  to: string;
  today: string;
  terms: readonly LoanTerms[];
  owed: number | null;
  paid: ReadonlyArray<{ date: string; principal: number | null }>;
}): number | null {
  const { from, to, today, terms, owed, paid } = input;
  const inYear = paid.filter((p) => p.date >= from && p.date <= to);
  const due = outlook(terms, owed, addDays(today, 1)).payments.filter(
    (p) => p.due >= from && p.due <= to && !paid.some((x) => Math.abs(daysBetween(x.date, p.due)) <= DUE_WINDOW_DAYS),
  );
  const total = inYear.reduce((s, p) => s + (p.principal ?? 0), 0) + due.reduce((s, p) => s + (p.principal ?? 0), 0);
  return total > 0 ? total : null;
}
