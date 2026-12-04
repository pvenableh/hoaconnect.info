/**
 * The loop from an idea to a Decision and to a Project (docs/spec-ideas.md,
 * "Statuses and the loop", Build order 4): what a draft decision and a new
 * project take from the idea, and who may see the idea a decision or a
 * project came from.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH } from "../decisions/editing";
import { refId } from "./records";

/** Plain text, escaped for HTML. */
export function escapeIdeaText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * An idea's plain-text body as HTML paragraphs: a blank line starts a new
 * paragraph, a single line break is a `<br>`. Every character is escaped, so
 * nothing a member typed is ever read as markup. The decisions body sanitizer
 * still runs on the result (draftFields), as it does on anything stored.
 */
export function ideaBodyHtml(body: unknown): string {
  const text = typeof body === "string" ? body.replace(/\r\n?/g, "\n").trim() : "";
  if (!text) return "";
  return text
    .split(/\n\s*\n/)
    .map((para) =>
      para
        .split("\n")
        .map((line) => escapeIdeaText(line.trim()))
        .filter(Boolean)
        .join("<br>")
    )
    .filter(Boolean)
    .map((p) => `<p>${p}</p>`)
    .join("");
}

/** At most `max` characters, cut at a word where one is near, with an ellipsis. */
function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The draft decision an idea is put to: its question is the idea's title, its
 * summary the body's first line (or the title when the body has none), its
 * write-up the body as paragraphs. No options: the editor adds them.
 */
export function ideaDecisionDraft(idea: { readonly title?: unknown; readonly body?: unknown }): { title: string; description: string; body: string } {
  const title = clip(String(idea.title ?? "").trim(), MAX_TITLE_LENGTH);
  const firstLine =
    (typeof idea.body === "string" ? idea.body : "")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  return { title, description: clip(firstLine || title, MAX_DESCRIPTION_LENGTH), body: ideaBodyHtml(idea.body) };
}

/** The project an approved idea starts: `planning`, shown to members, titled and described from the idea. */
export function ideaProjectDraft(idea: { readonly title?: unknown; readonly body?: unknown }): {
  title: string;
  description: string | null;
  status: "planning";
  member_visible: true;
} {
  const body = typeof idea.body === "string" ? idea.body.replace(/\r\n?/g, "\n").trim() : "";
  return { title: String(idea.title ?? "").trim(), description: body || null, status: "planning", member_visible: true };
}

/** An idea row as the From-an-idea reads have it. */
export interface LinkedIdeaRow {
  readonly id?: string | null;
  readonly title?: string | null;
  readonly is_hidden?: boolean | null;
  readonly user_created?: unknown;
  readonly date_created?: string | null;
}

/**
 * The idea a decision or a project came from, as the caller may have it: a
 * shown idea for anyone who sees the decision or project; a hidden one only
 * for whoever runs ideas and its author. The oldest visible one when several
 * link the same record. Never the author.
 */
export function linkedIdeaOut(
  rows: readonly LinkedIdeaRow[] | undefined,
  viewer: { readonly runs: boolean; readonly userId: string | null }
): { id: string; title: string } | null {
  const visible = [...(rows ?? [])]
    .filter((r) => r?.id)
    .filter((r) => r.is_hidden !== true || viewer.runs || (!!viewer.userId && refId(r.user_created) === viewer.userId))
    .sort((a, b) => String(a.date_created ?? "").localeCompare(String(b.date_created ?? "")));
  const first = visible[0];
  return first ? { id: String(first.id), title: String(first.title ?? "") } : null;
}

/** The fields a From-an-idea read needs. */
export const LINKED_IDEA_FIELDS = ["id", "title", "is_hidden", "user_created", "date_created"] as const;
