/**
 * The old agenda / minutes text fields as blocks (plan §8: "a meeting with text
 * and no paper opens the editor with that text already turned into blocks").
 * Nothing is stored by this; the editor saves when someone saves. No migration.
 *
 *   agenda  — one item per non-blank line ("1." / "a)" / "-" marks stripped, the
 *             numbering comes from the blocks).
 *   minutes — one paragraph per run of lines between blank lines, line breaks kept.
 *
 * The old fields may hold the odd stored tag; those are turned into line breaks
 * and dropped, never kept as markup.
 */
import { normalizeBlocks, type NormalizeOptions, type PaperBlock, type PaperKind } from "./blocks";

/** The standard board agenda, the five lines of plan §0. */
export const STANDARD_AGENDA_LINES = [
  "Call to order",
  "Review and approval of past minutes",
  "Election of officers",
  "Reserves presentation",
  "Adjournment",
] as const;

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

function plain(raw: string): string {
  return raw
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\r\n?/g, "\n");
}

const MARK = /^\s*(?:\d{1,3}[.)]|[A-Za-z][.)]|[-*•–])\s+/;

export function textToBlocks(kind: PaperKind, text: string | null | undefined, options?: NormalizeOptions): PaperBlock[] {
  const src = plain(text ?? "");
  if (!src.trim()) return [];
  if (kind === "agenda") {
    return normalizeBlocks(
      src
        .split("\n")
        .map((l) => l.replace(MARK, "").trim())
        .filter(Boolean)
        .map((t) => ({ type: "item", text: t })),
      options
    );
  }
  return normalizeBlocks(
    src
      .split(/\n\s*\n/)
      .map((p) => p.split("\n").map((l) => l.trim()).join("\n").trim())
      .filter(Boolean)
      .map((t) => ({ type: "paragraph", text: t })),
    options
  );
}

/** A new board meeting opens with this agenda already there. */
export function standardAgendaBlocks(options?: NormalizeOptions): PaperBlock[] {
  return normalizeBlocks(STANDARD_AGENDA_LINES.map((text) => ({ type: "item", text })), options);
}
