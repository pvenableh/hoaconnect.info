/**
 * A budget that changed after it was adopted (docs/spec-finance-dashboard.md
 * §10): `budgets.earlier_versions` keeps, for each change, the day it was made,
 * the reason and the figures before it. The budget's own lines are the latest.
 * Pure: no Directus, no clock.
 */
import { normalizeBudgetLines, type BudgetLine, type BudgetLineLike } from "./budget";

export interface BudgetVersion {
  /** The day the budget changed, YYYY-MM-DD: what the board says, not the day it was typed. */
  changed_on: string;
  reason: string;
  /** The figures before the change. */
  lines: BudgetLine[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The stored list, oldest first; anything unreadable is left out. */
export function budgetVersions(raw: unknown): BudgetVersion[] {
  let list = raw;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((v) => v && typeof v === "object" && DAY.test(String(v.changed_on)) && Array.isArray(v.lines))
    .map((v) => ({ changed_on: String(v.changed_on), reason: String(v.reason ?? ""), lines: normalizeBudgetLines(v.lines as BudgetLineLike[]) }))
    .sort((a, b) => a.changed_on.localeCompare(b.changed_on));
}

/** Why a change can't be dated that day, or null. */
export function changeDateProblem(versions: readonly BudgetVersion[], changedOn: string, today: string): string | null {
  if (changedOn > today) return "The change can't be in the future.";
  const last = versions.at(-1)?.changed_on;
  return last && changedOn < last ? "This budget already has a later change. Use that day or a later one." : null;
}

/** The list with the figures before this change. A second edit for the same day is part of the same change, so the first figures stay. */
export function withVersion(versions: readonly BudgetVersion[], change: BudgetVersion): BudgetVersion[] {
  return versions.at(-1)?.changed_on === change.changed_on ? [...versions] : [...versions, change];
}
