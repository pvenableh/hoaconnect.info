/**
 * The page editor's pure rules (docs/spec-page-themes.md §4, step 4): the shape
 * a new written block starts with, the comparison table's column edits, and what
 * a save would drop, so the editor can say so instead of losing it.
 *
 * Pure: no Directus, no Vue.
 */
import { normalizeLinks, type LandingLink } from "../utils/landing";
import {
  MAX_COMPARE_COLUMNS,
  MIN_COMPARE_COLUMNS,
  normalizePageBlocks,
  type PageBlock,
  type PageCompareBlock,
  type PageCompareCell,
  type PageInfoItem,
  type PageOption,
  type PageOptionVote,
  type PageWrittenBlock,
} from "./blocks";
import { WRITTEN_BLOCK_TEXT } from "./labels";

/** What the editor can add. A custom section is placed by HOA Connect, so it is not one. */
export type NewWrittenBlockType = Exclude<PageWrittenBlock["type"], "content" | "custom">;

export const newInfoItem = (): PageInfoItem => ({ label: "", title: "", text: "", value: "", links: [] });
export const newOption = (): PageOption => ({ eyebrow: "", title: "", text: "", chips: [], images: [], links: [], selected: false });
export const newVote = (): PageOptionVote => ({ email: "", subject: "", deadline: null, closed: false, note: "" });
const newCell = (): PageCompareCell => ({ text: "", tone: "none" });
export const newCompareRow = (columns: number) => ({ label: "", cells: Array.from({ length: columns }, newCell) });

const head = () => ({ number_label: "", category: "", title: "", body: "", continues: false });

export function makeWrittenBlock(type: NewWrittenBlockType, id: string): PageWrittenBlock {
  const base = { id, enabled: true };
  switch (type) {
    case "faq":
      return { ...base, type, title: "", items: [{ question: "", answer: "" }] };
    case "banner":
      return { ...base, type, eyebrow: "", tagline: "" };
    case "info_cards":
      return { ...base, ...head(), type, columns: 1, items: [newInfoItem()] };
    case "option_cards":
      return { ...base, ...head(), type, columns: 2, options: [newOption(), newOption()] };
    case "compare":
      return { ...base, ...head(), type, columns: ["", ""], rows: [newCompareRow(2)], footnote: "" };
  }
}

export function addCompareColumn(block: PageCompareBlock): void {
  if (block.columns.length >= MAX_COMPARE_COLUMNS) return;
  block.columns.push("");
  for (const row of block.rows) row.cells.push(newCell());
}

export function removeCompareColumn(block: PageCompareBlock, index: number): void {
  if (block.columns.length <= MIN_COMPARE_COLUMNS) return;
  block.columns.splice(index, 1);
  for (const row of block.rows) row.cells.splice(index, 1);
}

/** Move an item one place; out of range does nothing. */
export function moveItem<T>(list: T[], index: number, direction: -1 | 1): void {
  const to = index + direction;
  if (index < 0 || to < 0 || index >= list.length || to >= list.length) return;
  [list[index], list[to]] = [list[to]!, list[index]!];
}

// The vote deadline is stored as an instant; the field shows the editor's own clock.
const pad = (n: number) => String(n).padStart(2, "0");

export function deadlineToInput(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function deadlineFromInput(local: string | null | undefined): string | null {
  const d = local ? new Date(local) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}

// ── What a save would drop ──────────────────────────────────────────────────

const filled = (...values: unknown[]) => values.some((v) => (Array.isArray(v) ? v.length > 0 : !!String(v ?? "").trim()));

/** Why this link would be dropped; null when it is kept, or still empty. */
export function linkProblem(link: Partial<LandingLink>): string | null {
  if (!filled(link.label, link.url)) return null;
  if (!filled(link.label)) return "Give the link a label.";
  if (!filled(link.url)) return "Give the link an address.";
  return normalizeLinks([link], 1).length ? null : "Use an address starting with https://, mailto:, tel: or /.";
}

/** Why the email vote would be dropped; null when it is kept. */
export function voteEmailProblem(email: string): string | null {
  const [block] = normalizePageBlocks([{ type: "option_cards", vote: { email } }]);
  return block?.type === "option_cards" && block.vote ? null : "Enter one email address, or turn the vote off.";
}

function linksProblem(links: readonly LandingLink[] | undefined): string | null {
  for (const l of links ?? []) {
    const why = linkProblem(l);
    if (why) return why;
  }
  return null;
}

function blockProblem(b: PageBlock): string | null {
  if (b.type === "content") return linksProblem(b.links);
  if (b.type === "info_cards") {
    for (const [i, it] of b.items.entries()) {
      if (!filled(it.title, it.text, it.value) && (filled(it.label) || it.links.some((l) => filled(l.label, l.url))))
        return `Card ${i + 1} needs a title, text or big value.`;
      const why = linksProblem(it.links);
      if (why) return why;
    }
  }
  if (b.type === "option_cards") {
    for (const [i, o] of b.options.entries()) {
      const links = o.links.some((l) => filled(l.label, l.url));
      if (!filled(o.title) && (filled(o.eyebrow, o.text, o.chips.join("")) || o.images.length > 0 || o.selected || links))
        return `Option ${i + 1} needs a title.`;
      const why = linksProblem(o.links);
      if (why) return why;
    }
    if (b.vote) return voteEmailProblem(b.vote.email);
  }
  return null;
}

/** The first thing on the page a save would silently lose, named by its section. */
export function pageSaveProblem(blocks: readonly PageBlock[]): { id: string; message: string } | null {
  for (const b of blocks) {
    const why = blockProblem(b);
    if (!why) continue;
    const name = ("title" in b && b.title) || (b.type === "content" ? "Custom section" : WRITTEN_BLOCK_TEXT[b.type as Exclude<PageWrittenBlock["type"], "content">].label);
    return { id: b.id, message: `${name}: ${why}` };
  }
  return null;
}
