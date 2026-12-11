/**
 * The residents' Projects pages (docs/plan-ux-rollout.md W4.2): how a project
 * reads in a grouped list (status dot, target date, overdue) and which three
 * timeline steps a project's record leads with.
 */
import { formatCalendarDay } from "../calendar-day";
import { isProjectOverdue } from "../home/team-queue";

type ProjectLike = { id: string; status?: string | null; due_date?: string | null; title?: string | null };

const STATUS_ORDER = ["active", "planning", "on_hold", "completed", "archived"] as const;
const STATUS_LABEL: Record<string, string> = {
  planning: "Planning",
  active: "Active",
  on_hold: "On hold",
  completed: "Completed",
  archived: "Archived",
};

const statusOf = (p: { status?: string | null }) => (p.status && STATUS_LABEL[p.status] ? p.status : "planning");

/** A project's status in words ("On hold"); unknown or empty reads as Planning, as the pages always did. */
export const projectStatusText = (p: { status?: string | null }) => STATUS_LABEL[statusOf(p)]!;

/** Overdue is bad; on hold waits; active is under way; planning, done and archived are quiet. */
export function projectTone(p: { status?: string | null; due_date?: string | null }, today: string): "ok" | "warn" | "bad" | "neutral" {
  if (isProjectOverdue(p, today)) return "bad";
  const s = statusOf(p);
  if (s === "on_hold") return "warn";
  if (s === "active") return "ok";
  return "neutral";
}

/** The dot's spoken label: "Active, overdue". */
export const projectStatusLabel = (p: { status?: string | null; due_date?: string | null }, today: string) =>
  isProjectOverdue(p, today) ? `${projectStatusText(p)}, overdue` : projectStatusText(p);

/** The row's one meta line: "Target Mar 1, 2027 · Overdue", or "" with no target. */
export function projectMeta(p: { status?: string | null; due_date?: string | null }, today: string): string {
  if (!p.due_date) return "";
  const target = `Target ${formatCalendarDay(p.due_date)}`;
  return isProjectOverdue(p, today) ? `${target} · Overdue` : target;
}

/** Projects in status groups, Active first; the server's order holds inside a group; empty groups are left out. */
export function projectGroups<T extends ProjectLike>(rows: readonly T[]): { status: string; label: string; projects: T[] }[] {
  return STATUS_ORDER.map((status) => ({
    status,
    label: STATUS_LABEL[status]!,
    projects: rows.filter((p) => statusOf(p) === status),
  })).filter((g) => g.projects.length);
}

/**
 * The record's timeline, collapsed to three steps around where the project
 * stands: the last completed step and the two after it (the start when none is
 * done, the end when all are). `hidden` is how many "Show all" adds.
 */
export function timelineWindow<T extends { status?: string | null }>(events: readonly T[], size = 3): { shown: T[]; hidden: number } {
  if (events.length <= size) return { shown: [...events], hidden: 0 };
  let lastDone = -1;
  events.forEach((e, i) => {
    if (e.status === "completed") lastDone = i;
  });
  const start = Math.min(Math.max(lastDone, 0), events.length - size);
  return { shown: events.slice(start, start + size), hidden: events.length - size };
}
