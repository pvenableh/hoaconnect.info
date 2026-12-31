/**
 * Questions about past finances (docs/plan-finance-open-questions.md §2, §6):
 * one an admin, the President, the Treasurer or the Secretary puts to a named
 * person. Pure: the inputs are rows a route already read. (The questions the app
 * asks about how to label rows are past-questions.ts, a different thing.)
 *
 *   open      waits for the person asked
 *   answered  waits for someone who asks to read it and close it
 *   closed    kept, never reopened; a follow-up is a new question
 */
import type { PastBooksAccess } from "./past-access";

export const MAX_QUESTION = 2000;
export const MAX_ANSWER = 4000;
/** The note given on closing. */
export const MAX_CLOSED_NOTE = 2000;
export const MAX_QUESTION_ROWS = 100;
/** `past_question_rows.row_text`. */
export const MAX_ROW_TEXT = 300;

export const QUESTION_STATES = ["open", "answered", "closed"] as const;
export type QuestionState = (typeof QUESTION_STATES)[number];
export type QuestionAction = "answer" | "pass" | "close";

export const stateOf = (raw: unknown): QuestionState => ((QUESTION_STATES as readonly string[]).includes(raw as string) ? (raw as QuestionState) : "open");

export type StateRefusal = "closed" | "answered" | "note_required";

export const STATE_REFUSAL_TEXT: Record<StateRefusal, string> = {
  closed: "This question is closed. Ask a follow-up instead.",
  answered: "This question has an answer, so it cannot be passed to someone else. Close it, or ask a follow-up.",
  note_required: "Say why you are closing it without an answer.",
};

/**
 * Why this change cannot be made to a question in this state, or null:
 *   answer  open or answered (changing an answer)
 *   pass    open only
 *   close   open with a note, answered with or without one
 */
export function stateRefusal(state: QuestionState, action: QuestionAction, note?: string | null): StateRefusal | null {
  if (state === "closed") return "closed";
  if (action === "pass" && state === "answered") return "answered";
  if (action === "close" && state === "open" && !note?.trim()) return "note_required";
  return null;
}

/**
 * The person asked may answer: their membership is still active with the login
 * they had when asked, and they can open Past Years now.
 */
export function mayAnswer(input: {
  userId: string;
  askedUser: string | null;
  askedMember: { status?: string | null; user: string | null } | null;
  /** pastBooksAccess().canNote: reads Past Years, or a helper's grant holds. */
  canNote: boolean;
}): boolean {
  const { userId, askedUser, askedMember } = input;
  return !!userId && askedUser === userId && askedMember?.status === "active" && askedMember.user === userId && input.canNote;
}

/**
 * How the caller may answer: as the person asked ("self"), writing down what
 * they were told ("written"), or not. An asker never writes over an answer the
 * person typed themselves.
 */
export function answerAs(input: {
  state: QuestionState;
  isAsked: boolean;
  canAsk: boolean;
  askedUser: string | null;
  answeredBy: string | null;
}): "self" | "written" | "their_answer" | null {
  if (input.isAsked) return "self";
  if (!input.canAsk) return null;
  // Both empty: the person's login is gone, and their answer stays theirs.
  return input.state === "answered" && input.answeredBy === input.askedUser ? "their_answer" : "written";
}

export type WaitsOn = "person" | "askers" | null;

export const waitsOn = (state: QuestionState): WaitsOn => (state === "open" ? "person" : state === "answered" ? "askers" : null);

/**
 * In "Waiting for you": open and put to me, or answered and I asked it (and can
 * still close it). When whoever asked can no longer close it (`askerGone`), the
 * answer waits for everyone who can.
 */
export function waitsForMe(input: { state: QuestionState; isAsked: boolean; askedByMe: boolean; askerGone?: boolean; canAsk: boolean }): boolean {
  return input.state === "open" ? input.isAsked : input.state === "answered" && (input.askedByMe || !!input.askerGone) && input.canAsk;
}

/** Who reads a question: everyone who reads Past Years sees all; anyone else only their own. */
export const mayRead = (input: { canRead: boolean; userId: string; askedUser: string | null }): boolean =>
  input.canRead || (!!input.userId && input.askedUser === input.userId);

/**
 * What a change is checked against: the screen sends back the one it showed, so
 * a change made from an old screen is refused. `answerFile` is a mark for the
 * answer's file, never its id.
 */
export function questionVersion(q: { state?: unknown; askedMember: string | null; answeredAt: string | null; answerFile?: string | null }): string {
  const at = q.answeredAt ? new Date(q.answeredAt).getTime() : "";
  return `${stateOf(q.state)}|${q.askedMember ?? ""}|${at}${q.answerFile ? `|${q.answerFile}` : ""}`;
}

// ── Who can be asked ────────────────────────────────────────────────────────

export const ASK_GROUPS = ["board", "managers", "helpers"] as const;
export type AskGroupKey = (typeof ASK_GROUPS)[number];

export const ASK_GROUP_TEXT: Record<AskGroupKey, string> = {
  board: "Board and admins",
  managers: "Property managers",
  helpers: "Helpers",
};

export interface AskCandidate {
  memberId: string;
  userId: string;
  name: string;
  access: PastBooksAccess;
  /** An admin or a current board seat. */
  boardOrAdmin: boolean;
  /** An active Property Manager membership. */
  manager: boolean;
  /** Their helper grant's end, while it holds. */
  helperUntil: string | null;
}

/** Which list someone is in, or null when they cannot open Past Years. */
export function askGroupOf(c: AskCandidate): AskGroupKey | null {
  if (c.access.canRead) return c.boardOrAdmin ? "board" : c.manager ? "managers" : "board";
  return c.helperUntil ? "helpers" : null;
}

export function askGroups(candidates: readonly AskCandidate[]) {
  return ASK_GROUPS.map((key) => ({
    key,
    label: ASK_GROUP_TEXT[key],
    people: candidates
      .filter((c) => askGroupOf(c) === key)
      .map((c) => ({ memberId: c.memberId, name: c.name, ...(key === "helpers" ? { until: c.helperUntil } : {}) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  })).filter((g) => g.people.length);
}

/** "Mar 4, 2024 · Wire fee · −$45.00": a row as it was when asked, kept if the row goes. */
export function questionRowText(row: { date: string; name: string; amount: number }): string {
  const day = new Date(`${row.date.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const amount = `${row.amount < 0 ? "−" : "+"}$${Math.abs(row.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const room = MAX_ROW_TEXT - day.length - amount.length - 6;
  const name = row.name.length > room ? `${row.name.slice(0, room - 1)}…` : row.name;
  return `${day} · ${name} · ${amount}`;
}

/** The day a saved row text names, YYYY-MM-DD, or null when it names none. */
export function rowTextDay(text: string | null): string | null {
  const at = Date.parse(`${(text ?? "").split(" · ")[0]} UTC`);
  return Number.isNaN(at) ? null : new Date(at).toISOString().slice(0, 10);
}
