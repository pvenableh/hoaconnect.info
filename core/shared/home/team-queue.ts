// The team home's "items in my area's queue" (docs/plan-unified-experience.md
// §5): one row per helper area the person works, with what is waiting there.
// Pure; the component reads the counts.
import { areaLabel, type AreaKey } from "../transition/grants";

/** Where each helper area's waiting items are worked, and what "waiting" means. */
export const TEAM_QUEUE_AREAS: Partial<Record<AreaKey, { noun: string; path: string }>> = {
  // The member page lists drafts for a documents helper; /admin/documents is admin-only.
  documents: { noun: "draft document", path: "/documents" },
  feedback: { noun: "open poll", path: "/polls" },
  // Where the nav sends a projects helper (registry `projects-mgr`), not the residents' read-only list.
  projects: { noun: "overdue project", path: "/admin/projects" },
  responsibilities: { noun: "unassigned job", path: "/admin/responsibilities" },
};

/** A project still open (not completed or archived) whose due date has passed. `today` is YYYY-MM-DD. */
export function isProjectOverdue(p: { status?: string | null; due_date?: string | null }, today: string): boolean {
  return !["completed", "archived"].includes(p.status ?? "") && !!p.due_date && p.due_date.slice(0, 10) < today;
}

/** How many projects are overdue (isProjectOverdue): the team's Home row counts these. */
export function overdueProjectCount(rows: readonly { status?: string | null; due_date?: string | null }[], today: string): number {
  return rows.filter((p) => isProjectOverdue(p, today)).length;
}

/** Register jobs nobody holds, retired jobs left out. */
export function unassignedJobCount(rows: readonly { status?: string | null; holders?: readonly unknown[] | null }[]): number {
  return rows.filter((r) => r.status !== "retired" && !(r.holders?.length)).length;
}

export interface TeamQueueRow {
  area: AreaKey;
  label: string;
  count: number;
  /** "2 draft documents" */
  text: string;
  path: string;
}

/** Rows for the areas this person helps with that have a queue, in `helps` order. */
export function teamQueueRows(helps: readonly AreaKey[], counts: Partial<Record<AreaKey, number>>): TeamQueueRow[] {
  const rows: TeamQueueRow[] = [];
  for (const area of helps) {
    const def = TEAM_QUEUE_AREAS[area];
    if (!def) continue;
    const count = counts[area] ?? 0;
    rows.push({ area, label: areaLabel(area), count, text: `${count} ${def.noun}${count === 1 ? "" : "s"}`, path: def.path });
  }
  return rows;
}
