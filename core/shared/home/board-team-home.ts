import { vendorEndsOn, type VendorDates } from "../vendors/contract-end";
// What the board and team homes draw (docs/plan-unified-experience.md §5):
// pure shaping of tasks, vendors and approvals the app already reads.

export interface HomeTask {
  id: string;
  title?: string | null;
  status?: string | null;
  due_date?: string | null;
  parent_task?: string | null;
  date_completed?: string | null;
}

export const taskDone = (t: HomeTask) => t.status === "completed";

/** Open tasks first by due date (undated last), then by title: "my tasks". */
export function myOpenTasks<T extends HomeTask>(tasks: readonly T[]): T[] {
  return tasks
    .filter((t) => !taskDone(t))
    .sort((a, b) => {
      const da = a.due_date ? Date.parse(a.due_date) : Infinity;
      const db = b.due_date ? Date.parse(b.due_date) : Infinity;
      return da === db ? String(a.title ?? "").localeCompare(String(b.title ?? "")) : da < db ? -1 : 1;
    });
}

/** The team `Ring`: tasks done against tasks held. */
export function teamProgress(tasks: readonly HomeTask[]): { done: number; total: number } {
  return { done: tasks.filter(taskDone).length, total: tasks.length };
}

const shortDay = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * A task row's due line, worded as Home's acknowledgment and form rows are:
 * "Was due Nov 23" once the day has passed, else "Due Dec 4". `today` is YYYY-MM-DD.
 */
export function taskDueLabel(due: string | null | undefined, today: string): string {
  if (!due) return "No due date";
  return `${due.slice(0, 10) < today ? "Was due" : "Due"} ${shortDay(due)}`;
}

/** Open tasks whose due day is before `today` (YYYY-MM-DD). */
export function overdueTaskCount(tasks: readonly HomeTask[], today: string): number {
  return tasks.filter((t) => !taskDone(t) && !!t.due_date && t.due_date.slice(0, 10) < today).length;
}

export interface MyTaskGroups<T> {
  /** Open and past their due day, the longest overdue first. */
  overdue: T[];
  /** Open and not overdue: due soonest first, undated last (myOpenTasks). */
  open: T[];
  /** Done, the most recently finished first, at most `doneLimit`. */
  done: T[];
}

/**
 * The Tasks page's three groups, from the same rows Home's "Needs you" reads.
 * `today` is YYYY-MM-DD.
 */
export function myTaskGroups<T extends HomeTask>(tasks: readonly T[], today: string, doneLimit = 10): MyTaskGroups<T> {
  const open = myOpenTasks(tasks);
  const late = (t: T) => !!t.due_date && t.due_date.slice(0, 10) < today;
  const finished = (t: T) => t.date_completed ?? t.due_date ?? "";
  return {
    overdue: open.filter(late),
    open: open.filter((t) => !late(t)),
    done: tasks
      .filter(taskDone)
      .sort((a, b) => finished(b).localeCompare(finished(a)))
      .slice(0, doneLimit),
  };
}

export interface WeekDay {
  /** YYYY-MM-DD */
  date: string;
  /** Mon, Tue, … */
  label: string;
  /** Open tasks due that day. */
  due: number;
}

/** Seven days from `asOf` (UTC dates), with the open tasks due on each. */
export function weekStrip(tasks: readonly HomeTask[], asOf: Date): WeekDay[] {
  const start = Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate());
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start + i * 86_400_000);
    const date = d.toISOString().slice(0, 10);
    return {
      date,
      label: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
      due: tasks.filter((t) => !taskDone(t) && t.due_date?.slice(0, 10) === date).length,
    };
  });
}

export interface HomeVendor extends VendorDates {
  status?: string | null;
}

/**
 * The `Heatstrip` values for a year: one count per day a vendor's contract or
 * cover ends (`contract_end`, else the older `active_until`).
 */
export function vendorEndDays(vendors: readonly HomeVendor[], year: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of vendors) {
    const day = vendorEndsOn(v);
    if (v.status === "archived" || !day) continue;
    if (Number(day.slice(0, 4)) === year) out[day] = (out[day] ?? 0) + 1;
  }
  return out;
}
