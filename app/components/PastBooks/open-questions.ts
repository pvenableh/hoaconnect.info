/**
 * Questions about past finances on the screen (docs/spec-past-books.md §14.5):
 * what `GET questions` answers, and the pure words and grouping the cards use.
 * The rules are the server's (`core/shared/bank/open-questions.ts`).
 */
import { formatCalendarDay } from "#core/shared/calendar-day";
import type { QuestionState } from "#core/shared/bank/open-questions";

export interface QuestionRow {
  status: "here" | "removed" | "not_past";
  rowId: string | null;
  /** The fiscal year it is listed under; only a row that is here says one. */
  year?: number;
  date: string | null;
  amount: number | null;
  name: string | null;
  /** The row as it was when asked. */
  text: string | null;
  note: string | null;
}

export interface OpenQuestion {
  id: string;
  version: string;
  question: string;
  state: QuestionState;
  askedFor: { memberId: string | null; name: string; isMe: boolean };
  askedBy: string;
  askedAt: string | null;
  year: number | null;
  account: { id: string; name: string | null; mask: string | null } | null;
  statement: { id: string; accountId: string | null; periodStart: string | null; periodEnd: string | null; removed: boolean } | null;
  rows: QuestionRow[];
  answer: string | null;
  answeredBy: string | null;
  writtenDown: boolean;
  answeredAt: string | null;
  /** A file on the question, and one on the answer: opened by `fileHref`. */
  hasFile?: boolean;
  hasAnswerFile?: boolean;
  /** `theirs`: added by whoever wrote the answer as it now reads. */
  answerFile?: { name: string; addedBy: string | null; theirs: boolean } | null;
  closedBy: string | null;
  closedAt: string | null;
  closedNote: string | null;
  follows: string | null;
  access: { open: boolean; endedAt: string | null } | null;
  can: { answer: boolean; writeDown: boolean; pass: boolean; close: boolean };
}

export interface QuestionsAnswer {
  ready: boolean;
  canAsk: boolean;
  questions: OpenQuestion[];
  /** Ids, oldest first. */
  waiting: string[];
}

export interface AskGroup {
  key: string;
  label: string;
  people: Array<{ memberId: string; name: string; until?: string | null }>;
}

/** The forms a card opens. */
export type CardForm = "answer" | "write" | "pass" | "close";

/** A question being written in the Ask sheet. */
export interface AskDraft {
  question: string;
  memberId: string;
  year: string;
  accountId: string;
  statementId: string;
  /** Asked from rows: theirs, and then no year, account or statement. */
  rows?: Array<{ id: string; text: string }>;
  file?: File | null;
  /** The question is saved and only its file is not: what to attach it to. */
  saved?: { id: string; version: string };
}

export const QUESTION_FILE_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

/** Why a chosen file would be refused, or "". The server checks its bytes again. */
export function fileProblem(file: File): string {
  if (file.type && !QUESTION_FILE_ACCEPT.split(",").includes(file.type)) return "Attach a photo (JPEG, PNG or WebP) or a PDF.";
  if (file.size > 4 * 1024 * 1024) return "That file is over 4 MB. Take a smaller photo and try again.";
  return "";
}

export const fileHref = (orgId: string, questionId: string, which: "question" | "answer") =>
  `/api/org/past-books/questions/${encodeURIComponent(questionId)}/file?orgId=${encodeURIComponent(orgId)}&which=${which}`;

export async function sendQuestionFile(orgId: string, questionId: string, which: "question" | "answer", file: File, seen: string) {
  const form = new FormData();
  form.append("orgId", orgId);
  form.append("which", which);
  form.append("seen", seen);
  form.append("file", file, file.name);
  const r = await $fetch<{ question: OpenQuestion | null }>(`/api/org/past-books/questions/${encodeURIComponent(questionId)}/file`, { method: "POST", body: form });
  return r.question;
}

/** Who added the answer's file, when that needs saying. `takingOver`: the person asked is replacing a written-down answer. */
export function addedByLine(q: OpenQuestion, takingOver = false): string {
  const file = q.answerFile;
  if (!file || (file.theirs && !takingOver)) return "";
  if (!file.addedBy) return "Added with the written-down answer";
  return takingOver ? `Added by ${file.addedBy} with the written-down answer` : `Added by ${file.addedBy}`;
}

/** "Dec 31", with the year when it is not this one. */
export function shortDay(value: string | null, now = new Date()): string {
  if (!value) return "";
  const year = Number(formatCalendarDay(value, { year: "numeric" }));
  return formatCalendarDay(value, year === now.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

/** Whole days from the day it was asked: "today", "yesterday", "3 days ago". */
export function daysAgo(value: string | null, now = new Date()): string {
  if (!value) return "";
  const then = new Date(value);
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const n = Math.round((day(now) - day(then)) / 86_400_000);
  return n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
}

/** `withName`: beside a row, who was asked is said too. */
export const askedLine = (q: OpenQuestion, now = new Date(), withName = false) =>
  [withName ? `${q.askedBy} asked ${q.askedFor.name}` : `${q.askedBy} asked`, shortDay(q.askedAt, now), daysAgo(q.askedAt, now)].filter(Boolean).join(" · ");

export function statementLine(s: NonNullable<OpenQuestion["statement"]>): string {
  const full = (d: string | null) => formatCalendarDay(d, { month: "short", day: "numeric", year: "numeric" });
  const short = (d: string | null) => formatCalendarDay(d, { month: "short", day: "numeric" });
  const sameYear = s.periodStart?.slice(0, 4) === s.periodEnd?.slice(0, 4);
  return `Statement, ${sameYear ? short(s.periodStart) : full(s.periodStart)} to ${full(s.periodEnd)}`;
}

export function answeredLine(q: OpenQuestion, now = new Date()): string {
  const who = q.writtenDown ? `Written down by ${q.answeredBy}, for ${q.askedFor.name}` : q.askedFor.isMe ? "You answered" : `${q.askedFor.name} answered`;
  return [who, shortDay(q.answeredAt, now)].filter(Boolean).join(" · ");
}

export const closedLine = (q: OpenQuestion, now = new Date()) => [`Closed by ${q.closedBy}`, shortDay(q.closedAt, now)].filter(Boolean).join(" · ");

export const accessLine = (q: OpenQuestion, now = new Date()) =>
  q.access?.endedAt ? `${q.askedFor.name}'s access ended ${shortDay(q.access.endedAt, now)}.` : `${q.askedFor.name} can no longer open Past Years.`;

/** Access is only said about a question still waiting on the person. */
export const accessLost = (q: OpenQuestion) => q.state === "open" && !!q.access && !q.access.open;

export const followsLine = (first: OpenQuestion) => `Follows up: ${first.question.slice(0, 80)}${first.question.length > 80 ? "…" : ""}`;

export interface QuestionGroup {
  key: string;
  label: string;
  questions: OpenQuestion[];
}

/** The Open questions list: yours, each person's, the answered, then the closed. Oldest first; closed newest first. */
export function groupQuestions(questions: readonly OpenQuestion[], closedToo: boolean): QuestionGroup[] {
  const open = questions.filter((q) => q.state === "open");
  // By person, not by name: two people can share one.
  const personOf = (q: OpenQuestion) => q.askedFor.memberId ?? q.askedFor.name;
  const others = open.filter((q) => !q.askedFor.isMe);
  const people = [...new Map(others.map((q) => [personOf(q), q.askedFor.name]))].sort((a, b) => a[1].localeCompare(b[1]));
  const closed = questions.filter((q) => q.state === "closed").sort((a, b) => String(b.closedAt).localeCompare(String(a.closedAt)));
  return [
    { key: "mine", label: "Waiting for you", questions: open.filter((q) => q.askedFor.isMe) },
    ...people.map(([person, name]) => ({ key: `for-${person}`, label: `Waiting for ${name}`, questions: others.filter((q) => personOf(q) === person) })),
    { key: "answered", label: "Answered, to read and close", questions: questions.filter((q) => q.state === "answered") },
    ...(closedToo ? [{ key: "closed", label: "Closed", questions: closed }] : []),
  ].filter((g) => g.questions.length);
}

/** What was put to a helper and no longer waits for them: answered, then closed (with an answer or not), newest first. */
export function earlierForMe(questions: readonly OpenQuestion[], waiting: readonly string[]): OpenQuestion[] {
  const rank = (q: OpenQuestion) => (q.state === "closed" ? 1 : 0);
  return questions
    .filter((q) => q.askedFor.isMe && q.state !== "open" && !waiting.includes(q.id))
    .sort((a, b) => rank(a) - rank(b) || String(rank(b) ? b.closedAt : b.answeredAt).localeCompare(String(rank(a) ? a.closedAt : a.answeredAt)));
}

/** The chip over the rows a question is about. */
export const questionOnlyText = (question: string) => `Question: ${question.length > 40 ? `${question.slice(0, 40).trimEnd()}…` : question}`;

/** The row's mark: the one question not closed, or how many. */
export function rowMark(list: ReadonlyArray<{ state: QuestionState; forName: string; forMe: boolean }> | undefined): string {
  if (!list?.length) return "";
  if (list.length > 1) return `${list.length} open questions`;
  const q = list[0]!;
  if (q.state === "answered") return q.forMe ? "You answered" : `${q.forName} answered`;
  return `Question for ${q.forMe ? "you" : q.forName}`;
}

/** Each row's questions not yet closed, by row id. */
export function openByRow(questions: readonly OpenQuestion[]) {
  const map = new Map<string, Array<{ id: string; state: QuestionState; forName: string; forMe: boolean }>>();
  for (const q of questions) {
    if (q.state === "closed") continue;
    for (const r of q.rows) {
      if (r.rowId) map.set(r.rowId, [...(map.get(r.rowId) ?? []), { id: q.id, state: q.state, forName: q.askedFor.name, forMe: q.askedFor.isMe }]);
    }
  }
  return map;
}

/** Every question about a row, closed ones too, newest first: its Notes panel. */
export const questionsOfRow = (questions: readonly OpenQuestion[], rowId: string) =>
  questions.filter((q) => q.rows.some((r) => r.rowId === rowId)).sort((a, b) => String(b.askedAt).localeCompare(String(a.askedAt)));

/** Is this form's action still the viewer's to take? */
export function formAvailable(q: OpenQuestion, form: CardForm): boolean {
  if (q.state === "closed") return false;
  if (form === "answer") return q.can.answer;
  if (form === "write") return q.can.writeDown;
  if (form === "pass") return q.can.pass;
  return q.can.close;
}

/** Why a form's action is gone, from the question as it now reads (null: it is not listed any more). */
export function goneReason(q: OpenQuestion | null | undefined, form: CardForm): string {
  if (!q) return "not_found";
  if (q.state === "closed") return "closed";
  if (form === "pass" && q.state === "answered") return "answered";
  if (form === "write" && q.state === "answered" && !q.writtenDown) return "their_answer";
  return "not_yours";
}

/** What `QuestionKept` says, in two parts: the first is also the toast when no words were typed. */
export function lostText(reason: string, name: string, routeText?: string): { first: string; second: string } {
  const second = "Your words were not saved.";
  if (reason === "closed") return { first: "This question was closed while you were writing.", second };
  if (reason === "their_answer" || reason === "answered") return { first: `${name} answered while you were writing.`, second };
  if (reason === "not_found" || reason === "not_yours") return { first: "This question is no longer waiting for you.", second };
  return { first: routeText ?? "That could not be saved.", second };
}
