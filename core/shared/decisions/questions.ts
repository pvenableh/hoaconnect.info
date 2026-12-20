/**
 * Questions on one option of a decision (docs/spec-decision-track.md, slice 4).
 * A question is a decision comment carrying the option's key (`option_id`), an
 * answer a reply to it. Answered questions sit under the option for everyone
 * who sees the decision; one still waiting is its asker's and whoever runs
 * decisions'. They stay out of the decision's own thread.
 *
 * The caller passes rows already cut to what this viewer may read
 * (`decisionCommentsFor`).
 *
 * Pure: no Directus, no H3, no clock.
 */
import { sanitizeRichText } from "../rich-text";

export const MAX_QUESTION_LENGTH = 1000;

export interface QuestionPost {
  readonly id: string;
  /** Sanitized HTML. */
  readonly body: string;
  readonly by: string | null;
  readonly at: string | null;
}

export interface OptionQuestion extends QuestionPost {
  readonly optionKey: string;
  readonly answers: readonly QuestionPost[];
}

interface CommentRowIn {
  readonly id?: unknown;
  readonly option_id?: string | null;
  readonly parent_comment?: unknown;
  readonly body?: string | null;
  readonly user_created?: unknown;
  readonly date_created?: string | null;
}

const idOf = (v: unknown): string | null =>
  !v ? null : typeof v === "string" ? v : (v as { id?: unknown }).id ? String((v as { id?: unknown }).id) : null;

/** A question or an answer: not part of the decision's own thread. */
export const isOptionQuestionRow = (row: { readonly option_id?: string | null }): boolean => !!row.option_id;

/** A question (not an answer) that only its asker and whoever runs decisions may be shown until it is answered. */
export const isQuestion = (row: CommentRowIn): boolean => !!row.option_id && !idOf(row.parent_comment);

function post(row: CommentRowIn): QuestionPost {
  const who = row.user_created && typeof row.user_created === "object" ? (row.user_created as { first_name?: string; last_name?: string }) : null;
  return {
    id: String(row.id),
    body: sanitizeRichText(row.body ?? ""),
    by: who ? [who.first_name, who.last_name].filter(Boolean).join(" ") || null : null,
    at: row.date_created ?? null,
  };
}

export function optionQuestionsFor(
  rows: readonly CommentRowIn[],
  viewer: { readonly runs: boolean },
  userId: string
): OptionQuestion[] {
  const out: OptionQuestion[] = [];
  for (const row of rows) {
    if (!isQuestion(row)) continue;
    const answers = rows.filter((r) => idOf(r.parent_comment) === String(row.id)).map(post);
    if (!answers.length && !viewer.runs && idOf(row.user_created) !== userId) continue;
    out.push({ ...post(row), optionKey: row.option_id!, answers });
  }
  return out;
}

/** What a reader typed, as the comment's HTML. */
export function questionHtml(text: string): string {
  const escaped = text.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<p>${escaped.replace(/\n/g, "<br>")}</p>`;
}
