/**
 * The staff request queue (docs/plan-ux-rollout.md W7.1, 2.9 Queues): the tab
 * line `Open · Mine · Waiting`, what waits longest past its SLA first, and the
 * row's few words (age, the person it is about, the assignee's initials).
 * Shared by `admin/requests` and `manage/inquiries`.
 *
 * Pure: no Vue, no Directus. The clock is an argument.
 */
import { approvalAge } from "../money/approval-order";

export type QueueTab = "open" | "mine" | "waiting";

type Person = { id?: string | null; first_name?: string | null; last_name?: string | null } | string | null | undefined;

export interface QueueRow {
  id: string;
  status?: string | null;
  due_date?: string | null;
  date_created?: string | null;
  assigned_to?: Person;
  submitted_by?: Person;
  member?: Person;
}

/** A request nobody needs to act on any more. */
export const isFinished = (r: Pick<QueueRow, "status">): boolean => r.status === "resolved" || r.status === "closed";

/** Days an open request may wait before it counts as past its SLA (no due date set). */
export const SLA_DAYS = 7;

const DAY = 86_400_000;
const time = (s: string | null | undefined): number | null => {
  if (!s) return null;
  // A bare date is that day's end locally: due "2026-12-10" is not late on the 10th.
  const t = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T23:59:59` : s).getTime();
  return Number.isFinite(t) ? t : null;
};

/** Past its due date, or open longer than SLA_DAYS when it has none. Finished requests never are. */
export function pastSla(r: QueueRow, now: Date = new Date()): boolean {
  if (isFinished(r)) return false;
  const due = time(r.due_date);
  if (due != null) return due < now.getTime();
  const created = time(r.date_created);
  return created != null && now.getTime() - created > SLA_DAYS * DAY;
}

/** "3 d" or "today", from when it was sent. */
export const queueAge = (r: QueueRow, now: Date = new Date()): string => approvalAge(r.date_created, now);

/** Past SLA first, then the rest; oldest first within each. */
export function orderQueue<T extends QueueRow>(rows: readonly T[], now: Date = new Date()): T[] {
  const created = (r: T) => time(r.date_created) ?? Number.MAX_SAFE_INTEGER;
  return [...rows].sort((a, b) => {
    const pa = pastSla(a, now) ? 0 : 1;
    const pb = pastSla(b, now) ? 0 : 1;
    return pa - pb || created(a) - created(b);
  });
}

export const idOf = (p: Person): string | null => (p == null ? null : typeof p === "string" ? p : (p.id ?? null));

export function inTab(r: QueueRow, tab: QueueTab, me: string | null | undefined): boolean {
  if (tab === "mine") return !!me && idOf(r.assigned_to) === me;
  if (tab === "waiting") return r.status === "waiting";
  return true;
}

/** Each tab's count over the rows the filters leave. */
export function tabCounts(rows: readonly QueueRow[], me: string | null | undefined): Record<QueueTab, number> {
  const out: Record<QueueTab, number> = { open: 0, mine: 0, waiting: 0 };
  for (const r of rows) for (const t of ["open", "mine", "waiting"] as const) if (inTab(r, t, me)) out[t]++;
  return out;
}

/** "SL" for Sam Lee; "?" when there is no name. */
export function initialsOf(p: Person): string {
  if (!p || typeof p === "string") return "";
  const s = [p.first_name, p.last_name]
    .map((x) => (x ?? "").trim()[0] ?? "")
    .join("")
    .toUpperCase();
  return s || "?";
}

/** Initials from a display name: "Sam Lee" → "SL". */
export function initialsOfName(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0]![0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]![0] ?? "") : "")).toUpperCase();
}
