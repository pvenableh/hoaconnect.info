/**
 * One thread per record, and the inbox row it gives each person
 * (docs/plan-inbox-and-presence.md §2.2). Pure: the server util and the routes
 * feed it rows and write what it answers.
 *
 * Directus has no composite unique keys, so each table carries one unique
 * string built from the parts (scripts/add-inbox-and-presence.ts). Every write
 * builds the key here.
 */

/** `hoa_threads.thread_key`: <organization>|<target_collection>|<target_id>. */
export function threadKey(orgId: string, targetCollection: string, targetId: string): string {
  return `${orgId}|${targetCollection}|${targetId}`;
}

/** `hoa_thread_follows.follow_key`: <thread>|<user>. */
export function followKey(threadId: string, userId: string): string {
  return `${threadId}|${userId}`;
}

/** The longest title kept on a thread row. */
export const THREAD_TITLE_MAX = 200;

/** A record's name, trimmed and capped; a record with none reads "Untitled". */
export function threadTitle(value: unknown): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text ? text.slice(0, THREAD_TITLE_MAX) : "Untitled";
}

export interface ExistingFollow {
  user: string;
  muted?: boolean | null;
}

export interface FollowPlan {
  /** People who may read this comment and have no row yet: they get one. */
  create: string[];
  /** Rows to mark unread: may read it, not the author, not muted. */
  unread: string[];
  /** The author's row: activity stamped, unread false. Null when the author may not read it. */
  author: string | null;
}

/**
 * What a new published comment does to a thread's follow rows.
 *
 * - `involved`: who the notification step treats as involved (author, mentioned,
 *   earlier commenters, the record's submitter and assignee).
 * - `readers`: of everyone involved or already following, who may read THIS comment.
 *   An internal note therefore reaches staff rows only, and someone who lost access
 *   keeps their row but is not marked unread.
 * - A muted row never turns unread.
 */
export function planFollows(input: {
  existing: readonly ExistingFollow[];
  involved: readonly string[];
  readers: readonly string[];
  authorId: string | null;
}): FollowPlan {
  const readers = new Set(input.readers);
  const have = new Map(input.existing.map((f) => [f.user, f.muted === true]));
  const create = [...new Set(input.involved)].filter((id) => readers.has(id) && !have.has(id));
  const rowed = new Set([...have.keys(), ...create]);
  const unread = [...rowed].filter((id) => readers.has(id) && id !== input.authorId && have.get(id) !== true);
  const author = input.authorId && readers.has(input.authorId) ? input.authorId : null;
  return { create, unread, author };
}

// ── The inbox ───────────────────────────────────────────────────────────────

export type InboxKind = "record" | "board" | "dm";

export interface InboxRow {
  /** "follow:<id>" or "channel:<id>". */
  id: string;
  kind: InboxKind;
  /** The record's collection, for its icon. Null for a channel. */
  collection: string | null;
  /** The record's id, for Mark read and Stop following. Null (or absent) for a channel. */
  targetId?: string | null;
  title: string;
  /** Where opening it goes; null when the record has no page the bell knows. */
  path: string | null;
  /** The last actor's name ("Dana"), or null. */
  actor: string | null;
  at: string | null;
  unread: boolean;
  muted: boolean;
  /** The newest comment I may read mentioned me; cleared when I read the thread. Record rows only. */
  mentioned?: boolean;
}

const time = (v: string | null | undefined) => (v ? new Date(v).getTime() || 0 : 0);

/** Newest first, muted rows last. */
export function sortInbox(rows: readonly InboxRow[]): InboxRow[] {
  return [...rows].sort((a, b) => Number(a.muted) - Number(b.muted) || time(b.at) - time(a.at));
}

/** The badge: unread rows that are not muted. */
export function inboxUnread(rows: readonly InboxRow[]): number {
  return rows.filter((r) => r.unread && !r.muted).length;
}

/** The first name or the whole display name, for "Dana replied". */
export function actorLabel(user: { first_name?: string | null; last_name?: string | null } | null | undefined): string | null {
  const first = user?.first_name?.trim();
  const last = user?.last_name?.trim();
  return [first, last].filter(Boolean).join(" ") || null;
}
