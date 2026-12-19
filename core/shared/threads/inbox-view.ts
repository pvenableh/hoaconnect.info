/**
 * How an inbox row reads (docs/plan-inbox-and-presence.md §2.3): its icon, its
 * one line, its time, and the Unread filter. Pure, for the page and the tests.
 */
import type { InboxRow } from "./rules";

/** The record type's own icon; the board room is a lock, a direct message an avatar (the page draws it). */
const RECORD_ICONS: Record<string, string> = {
  hoa_requests: "lucide:clipboard-list",
  hoa_documents: "lucide:file-text",
  hoa_meetings: "lucide:calendar-days",
  hoa_polls: "lucide:vote",
  hoa_ideas: "lucide:lightbulb",
  hoa_announcements: "lucide:megaphone",
  hoa_projects: "lucide:kanban-square",
  payment_requests: "lucide:receipt",
};

export function inboxIcon(row: Pick<InboxRow, "kind" | "collection">): string {
  if (row.kind === "board") return "lucide:lock";
  if (row.kind === "dm") return "lucide:user-round";
  return (row.collection && RECORD_ICONS[row.collection]) || "lucide:message-circle";
}

/** "Dana replied" or "Dana mentioned you"; a room with no one named says what it is. */
export function inboxLine(row: Pick<InboxRow, "kind" | "actor" | "mentioned">): string {
  if (row.kind === "record" && row.mentioned && row.actor !== "You") return row.actor ? `${row.actor} mentioned you` : "Mentioned you";
  if (row.kind === "record") return row.actor ? `${row.actor} replied` : "New reply";
  return row.kind === "dm" ? "Direct message" : "Board only";
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "Just now", "5m", "3h", "Yesterday", "Mon", "Dec 3", "Dec 3, 2025". */
export function inboxWhen(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const at = new Date(iso);
  const t = at.getTime();
  if (!Number.isFinite(t)) return "";
  const diff = now.getTime() - t;
  if (diff < MIN) return "Just now";
  if (diff < HOUR) return `${Math.floor(diff / MIN)}m`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (t >= startOfToday) return `${Math.floor(diff / HOUR)}h`;
  if (t >= startOfToday - DAY) return "Yesterday";
  if (t >= startOfToday - 6 * DAY) return at.toLocaleDateString("en-US", { weekday: "short" });
  const sameYear = at.getFullYear() === now.getFullYear();
  return at.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

export type InboxFilter = "all" | "unread";

/** The Unread filter keeps unread rows that are not muted, as the badge counts them. */
export function filterInbox(rows: readonly InboxRow[], filter: InboxFilter): InboxRow[] {
  return filter === "unread" ? rows.filter((r) => r.unread && !r.muted) : [...rows];
}

/** A record row's follow id ("follow:<id>"), for taking it off the badge at once. */
export function followIdOf(row: Pick<InboxRow, "id">): string | null {
  return row.id.startsWith("follow:") ? row.id.slice("follow:".length) : null;
}

export function channelIdOf(row: Pick<InboxRow, "id">): string | null {
  return row.id.startsWith("channel:") ? row.id.slice("channel:".length) : null;
}
