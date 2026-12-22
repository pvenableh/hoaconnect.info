/**
 * What a form says before saving when its date falls in a signed-off month
 * (docs/spec-month-close.md §3.2; package C.2). Pure.
 *
 *   lockNotice("2026-11-28", new Set(["2026-11"]))
 *   → "November is signed off. This will be booked on December 1 as a November correction."
 */
import { placeInOpenMonth } from "../books/draft";
import { monthName } from "./months";

export function lockNotice(date: string | null | undefined, lockedPeriods: ReadonlySet<string> | readonly string[]): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) return null;
  const locked = lockedPeriods instanceof Set ? lockedPeriods : new Set(lockedPeriods as readonly string[]);
  const placed = placeInOpenMonth(date.slice(0, 10), locked);
  if (!placed.corrects_period) return null;
  const was = monthName(placed.corrects_period);
  const day = Number(placed.entry_date.slice(8, 10));
  return `${was} is signed off. This will be booked on ${monthName(placed.period)} ${day} as a ${was} correction.`;
}
