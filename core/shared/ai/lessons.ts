/**
 * Lessons from a person's decisions on proposals, computed by rule: no model,
 * no cost, and each one can be traced to the cards behind it
 * (docs/plan-ai-companion.md §3.3).
 *
 * Two rules, per person and action type, over that person's most recent
 * decisions of the type:
 *   - Skips: at least 3 of the last 4 were skipped. If 3 or more share one
 *     reason the lesson says why; otherwise it says only that they were skipped.
 *   - Edits: the same field was changed on at least 3 of the last 5.
 *
 * Ids are stable ("skip:notify_board:not_needed", "edit:schedule_meeting:meeting_date")
 * so a later package can store a "forgotten" list and filter by id.
 *
 * Pure. The caller passes one person's rows; this never reads or decides who.
 */
import { actionByKey } from "./actions";
import { readFeedback, type SkipReason } from "./feedback";

export interface LessonRow {
  action_type: string;
  /** `rejected`, `executed`, `approved` or `failed`. Anything else is not a decision. */
  status: string;
  feedback?: unknown;
  /** When it was decided: newest first wins. */
  decided_at?: string | null;
  /** Retired by the expiry sweep, not by a person: never counted. */
  auto_expired?: boolean;
}

export interface Lesson {
  /** Stable, so it can be forgotten and stay forgotten. */
  id: string;
  kind: "skip" | "edit";
  action_type: string;
  text: string;
  /** How many of the last `of` decisions this rests on. */
  count: number;
  of: number;
}

export const MAX_LESSONS = 8;
export const SKIP_WINDOW = 4;
export const SKIP_MIN = 3;
export const EDIT_WINDOW = 5;
export const EDIT_MIN = 3;

const REASON_PHRASE: Record<SkipReason, string> = {
  wrong_details: "because the details were wrong",
  wrong_person: "because they named the wrong person",
  not_now: "because it was not the right time",
  not_needed: "as not needed",
};

/** What the proposal is called in "You skipped 3 of the last 4 '…' proposals". */
function typeLabel(type: string): string {
  return actionByKey(type)?.label ?? type.replace(/_/g, " ");
}

/** The thing edited, as a plain phrase for the "You usually change …" line. */
const EDIT_OBJECT: Record<string, string> = {
  schedule_meeting: "a scheduled meeting",
  send_email: "an email",
  post_announcement: "an announcement",
  notify_board: "a board note",
  create_task: "a task",
  add_comment: "a note",
  create_request: "a request",
  update_request_status: "a request's status",
  assign_request: "a request's assignee",
  update_member_field: "a member's details",
  log_violation: "a violation",
  assign_vendor: "a vendor assignment",
  set_due_date: "a due date",
};

const FIELD_PHRASE: Record<string, string> = {
  title: "the title",
  subject: "the subject",
  body_html: "the wording",
  body: "the wording",
  content: "the wording",
  description: "the description",
  value: "the value",
  due_date: "the due date",
  meeting_date: "the time",
  agenda: "the agenda",
  priority: "the priority",
  status: "the status",
};

function fieldPhrase(field: string): string {
  return FIELD_PHRASE[field] ?? `the ${field.replace(/_/g, " ").toLowerCase()}`;
}

const isDecision = (r: LessonRow) =>
  !r.auto_expired && ["rejected", "executed", "approved", "failed"].includes(String(r.status));

function newestFirst(rows: LessonRow[]): LessonRow[] {
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const ta = a.r.decided_at ? Date.parse(a.r.decided_at) : NaN;
      const tb = b.r.decided_at ? Date.parse(b.r.decided_at) : NaN;
      if (Number.isNaN(ta) || Number.isNaN(tb)) return a.i - b.i;
      return tb - ta || a.i - b.i;
    })
    .map((x) => x.r);
}

const topField = (field: string) => field.split(".")[0] as string;

export function computeLessons(rows: LessonRow[]): Lesson[] {
  const byType = new Map<string, LessonRow[]>();
  for (const r of newestFirst(rows.filter(isDecision))) {
    const list = byType.get(r.action_type) ?? [];
    list.push(r);
    byType.set(r.action_type, list);
  }

  const out: Lesson[] = [];
  for (const [type, decided] of byType) {
    // Skips
    const skipWindow = decided.slice(0, SKIP_WINDOW);
    const skipped = skipWindow.filter((r) => r.status === "rejected");
    if (skipped.length >= SKIP_MIN) {
      const reasons = new Map<SkipReason, number>();
      for (const r of skipped) {
        const reason = readFeedback(r.feedback).reason;
        if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      }
      const label = typeLabel(type);
      const top = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] >= SKIP_MIN) {
        out.push({
          id: `skip:${type}:${top[0]}`,
          kind: "skip",
          action_type: type,
          text: `You skipped ${top[1]} of the last ${skipWindow.length} '${label}' proposals ${REASON_PHRASE[top[0]]}.`,
          count: top[1],
          of: skipWindow.length,
        });
      } else {
        out.push({
          id: `skip:${type}:any`,
          kind: "skip",
          action_type: type,
          text: `You skipped ${skipped.length} of the last ${skipWindow.length} '${label}' proposals.`,
          count: skipped.length,
          of: skipWindow.length,
        });
      }
    }

    // Edits: only a card that was approved can carry an edit, but a skipped one may too.
    const editWindow = decided.slice(0, EDIT_WINDOW);
    const fields = new Map<string, number>();
    for (const r of editWindow) {
      const seen = new Set((readFeedback(r.feedback).edits ?? []).map((e) => topField(e.field)));
      for (const f of seen) fields.set(f, (fields.get(f) ?? 0) + 1);
    }
    for (const [field, count] of fields) {
      if (count < EDIT_MIN) continue;
      const what = EDIT_OBJECT[type] ?? `a '${typeLabel(type)}' proposal`;
      out.push({
        id: `edit:${type}:${field}`,
        kind: "edit",
        action_type: type,
        text: `You usually change ${fieldPhrase(field)} on ${what}.`,
        count,
        of: editWindow.length,
      });
    }
  }

  return out
    .sort((a, b) => b.count / b.of - a.count / a.of || b.count - a.count || a.id.localeCompare(b.id))
    .slice(0, MAX_LESSONS);
}

/**
 * The block a staff-assistant turn carries (docs/plan-ai-companion.md §3.6 rule 1).
 * Placed after the cached org block, so the cached prefix never changes. Empty
 * when there is nothing to say. At most MAX_LESSONS lines; the heading says a
 * record or the person's own words in the conversation still win.
 */
export function renderLessonsBlock(lessons: Pick<Lesson, "text">[] | null | undefined): string | null {
  const lines = (lessons ?? [])
    .map((l) => String(l?.text ?? "").trim())
    .filter(Boolean)
    .slice(0, MAX_LESSONS);
  if (!lines.length) return null;
  return [
    "LESSONS FROM THIS PERSON'S DECISIONS — what they skipped or changed on your past proposals. Propose it their way the first time; a record or the person's own words in this conversation still win over a lesson.",
    ...lines.map((l) => `- ${l}`),
  ].join("\n");
}
