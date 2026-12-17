/**
 * What comes after a decision on a card (docs/plan-ai-companion.md §3.7).
 * PURE: no Vue, no Directus, no clock (the caller gives `now`).
 *
 * After a card has been decided, the card says ONE of:
 *   · the one next step, as a sentence ("Scheduled. Next: draft the notice?"),
 *   · that it is finished,
 *   · where something waits on someone else, who or what it waits on,
 *   · that it did not happen (failed, undone, skipped, expired).
 * Never a menu. It is read from what the executor really did and returned
 * (`core/server/utils/ai-actions.ts`): a failed, undone or still-pending card
 * never reads as done, and an outbound draft reads as a draft waiting for a
 * person, never as sent.
 *
 * A next step is one of two kinds, and nothing runs until the person presses:
 *   · open: opens a page. Free.
 *   · ask: sends one request to the assistant, which spends credits, so the
 *     button carries the spend mark. Only offered where the host can send it
 *     (`canAsk`); elsewhere the card just says it is finished.
 * Both only claim what the product does today.
 */
import { isLetterType } from "./letter";

export type FollowNext =
  | { kind: "open"; label: string; to: string }
  | { kind: "ask"; label: string; prompt: string };

export interface FollowThrough {
  tone: "next" | "finished" | "waiting" | "stopped";
  text: string;
  next: FollowNext | null;
}

export interface FollowRow {
  id?: string | null;
  action_type?: string | null;
  status?: string | null;
  title?: string | null;
  payload?: Record<string, any> | null;
  result?: Record<string, any> | null;
  error_message?: string | null;
  conversation?: string | { id?: string | null } | null;
  date_created?: string | null;
  date_updated?: string | null;
}

export interface FollowOptions {
  /** Every card the host holds, to see whether the follow-up already exists. */
  siblings?: readonly FollowRow[];
  /** The host can send the assistant a request. */
  canAsk?: boolean;
  /** Milliseconds since the epoch. Without it the age check is skipped. */
  now?: number;
}

/** A decided card older than this is history, not a moment to offer anything. */
export const FOLLOW_WINDOW_MS = 2 * 24 * 3600 * 1000;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const idOf = (v: unknown): string | null => (typeof v === "string" || typeof v === "number") && ID_RE.test(String(v)) ? String(v) : null;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const convOf = (r: FollowRow): string => {
  const c = r.conversation;
  return str(typeof c === "object" && c ? c.id : c);
};

const wasUndone = (r: FollowRow) => r.result?._undone === true;
const isExpired = (r: FollowRow) => r.status === "rejected" && str(r.error_message).startsWith("auto-expired");

/** The card the follow-up would be: a notice for a meeting is an email or an announcement. */
const NOTICE_TYPES = ["send_email", "post_announcement"];

/** The same conversation already holds a live notice made after this meeting card. */
function hasNoticeAlready(row: FollowRow, siblings: readonly FollowRow[]): boolean {
  const conv = convOf(row);
  if (!conv) return false;
  const since = Date.parse(row.date_created ?? "");
  return siblings.some((s) => {
    if (s === row || !s.action_type || !NOTICE_TYPES.includes(s.action_type)) return false;
    if (convOf(s) !== conv) return false;
    if (!["pending", "approved", "executed"].includes(String(s.status))) return false;
    if (wasUndone(s)) return false;
    const made = Date.parse(s.date_created ?? "");
    return Number.isNaN(since) || Number.isNaN(made) || made >= since;
  });
}

function noticePrompt(p: Record<string, any>): string {
  const title = str(p.title);
  const when = str(p.meeting_date);
  const where = str(p.location);
  const about = title ? `the meeting “${title}”` : "the meeting";
  return `Draft a notice for ${about}${when ? ` on ${when}` : ""}${where ? ` at ${where}` : ""}. Make it a draft email for me to review.`;
}

const done = (text: string): FollowThrough => ({ tone: "finished", text, next: null });

/**
 * The line a card shows after its decision, or null when it has nothing to say
 * (still waiting for a decision, a kind that is not known, or old history).
 */
export function followThrough(row: FollowRow | null | undefined, opts: FollowOptions = {}): FollowThrough | null {
  if (!row?.action_type) return null;
  const status = String(row.status ?? "");

  if (opts.now != null) {
    const at = Date.parse(row.date_updated ?? row.date_created ?? "");
    if (!Number.isNaN(at) && opts.now - at > FOLLOW_WINDOW_MS) return null;
  }

  if (status === "failed") {
    return { tone: "stopped", text: "It didn't go through, so nothing here is done.", next: null };
  }
  if (status === "rejected") {
    return {
      tone: "stopped",
      text: isExpired(row) ? "Expired with no answer. Nothing was changed." : "Not done. Nothing was changed.",
      next: null,
    };
  }
  // Pending and approved are not decided and run yet: the card's own controls speak.
  if (status !== "executed") return null;

  const type = row.action_type;
  const outbound = isLetterType(type);

  if (wasUndone(row)) {
    const kind = row.result?._undo?.kind;
    const text = outbound
      ? "Undone. The draft is removed, and nothing was sent."
      : kind === "restore"
        ? "Undone. It is back as it was."
        : "Undone. What it made is removed.";
    return { tone: "stopped", text, next: null };
  }

  const r = row.result ?? {};
  const p = row.payload ?? {};

  switch (type) {
    case "create_task":
      return done("Done. The task is added.");
    case "add_comment":
      return done("Done. The note is added.");
    case "create_request": {
      const id = idOf(r.requestId);
      if (!id) return done("Done. The request is opened.");
      return {
        tone: "next",
        text: "Opened. Next: assign it?",
        next: { kind: "open", label: "Open the request", to: `/admin/requests/${id}` },
      };
    }
    case "update_request_status":
      return done(str(r.status) ? `Done. The request is now ${str(r.status).replace(/_/g, " ")}.` : "Done. The request's status is changed.");
    case "assign_request":
      return done(str(r.assignedTo) ? `Done. It is assigned to ${str(r.assignedTo)}.` : "Done. The request is assigned.");
    case "update_member_field":
      return done(str(r.field) ? `Done. The member's ${str(r.field)} is updated.` : "Done. The member is updated.");
    case "log_violation":
      return done("Logged as an open violation. Nothing has been sent to the member.");
    case "assign_vendor":
      return done("Done. The vendor is on the project.");
    case "set_due_date":
      return done(str(r.dueDate) ? `Done. The due date is ${str(r.dueDate)}.` : "Done. The due date is set.");
    case "schedule_meeting": {
      const base = "Scheduled, and not published yet.";
      if (hasNoticeAlready(row, opts.siblings ?? [])) return done(`${base} The notice is already in this conversation.`);
      if (!opts.canAsk) return done(base);
      return {
        tone: "next",
        text: `${base} Next: draft the notice?`,
        next: { kind: "ask", label: "Draft the notice", prompt: noticePrompt(p) },
      };
    }
    case "send_email": {
      const id = idOf(r.emailId);
      return {
        tone: "waiting",
        text: "Saved as a draft email. Nothing has been sent. It waits for you to open it and send it.",
        next: id ? { kind: "open", label: "Open the draft", to: `/admin/communications/${id}` } : null,
      };
    }
    case "post_announcement":
      return {
        tone: "waiting",
        text: "Saved as a draft announcement. Nothing has gone out. It waits for a person to publish it.",
        next: null,
      };
    case "notify_board":
      return {
        tone: "waiting",
        text: "Saved as a draft for the board. Nothing has gone out. It waits for a person to publish it.",
        next: null,
      };
    default:
      return null;
  }
}

/**
 * After Approve Selected: ONE calm line for the whole batch instead of a line
 * per card. It says how many were approved and, if any card has a free next
 * step, names the first one and says why that one. Nothing that spends credits
 * is ever chosen, and nothing is run.
 */
export function batchFollowLine(rows: readonly (FollowRow | null | undefined)[]): string {
  const ran = rows.filter((r): r is FollowRow => !!r && r.status === "executed" && !wasUndone(r));
  if (!ran.length) return "";
  const head = ran.length === 1 ? "Approved 1." : `Approved ${ran.length}.`;
  const lines = ran.map((r) => ({ row: r, line: followThrough(r, { canAsk: false }) }));
  if (ran.length === 1) return `${head} ${lines[0]!.line?.text ?? ""}`.trim();

  const withNext = lines.filter((l) => l.line?.next?.kind === "open");
  if (!withNext.length) return `${head} None of them needs anything more.`;
  const chosen = withNext[0]!;
  const label = chosen.line!.next!.label.charAt(0).toLowerCase() + chosen.line!.next!.label.slice(1);
  const name = str(chosen.row.title);
  const rest = withNext.length > 1 ? "I left the others out so this stays short." : "The others need nothing more.";
  return `${head} One thing could come next: ${label}${name ? ` (${name})` : ""}. I chose it because it costs nothing and only opens a page. ${rest}`;
}
