/**
 * Numbering for a paper's items (plan §2): top-level items 1, 2, 3; their
 * children a, b, c; the level below that is a bullet. Numbering runs on across
 * sections (an agenda's "1" is not 1 again after "Old business"); paragraphs and
 * callouts do not take a number. One flat list of rows is what the page, the PDF
 * and the email all draw from.
 */
import type { PaperBlock, ItemBlock } from "./blocks";

export interface PaperRow {
  /** The block's id (an item's own, a callout's own). */
  id: string;
  block: PaperBlock | ItemBlock;
  /** 0 for anything at the top, 1 and 2 for nested items. */
  depth: number;
  /** "1.", "a.", "•", or "" for a block that takes no number. */
  label: string;
}

/** 1 → a, 26 → z, 27 → aa. */
export function letterLabel(n: number): string {
  let s = "";
  let k = Math.max(1, Math.floor(n));
  while (k > 0) {
    k -= 1;
    s = String.fromCharCode(97 + (k % 26)) + s;
    k = Math.floor(k / 26);
  }
  return s;
}

export function itemLabel(depth: number, position: number): string {
  if (depth === 0) return `${position}.`;
  if (depth === 1) return `${letterLabel(position)}.`;
  return "•";
}

/** Every block and nested item in reading order, each with its label. */
export function paperRows(blocks: readonly PaperBlock[]): PaperRow[] {
  const rows: PaperRow[] = [];
  let top = 0;
  const walk = (items: readonly ItemBlock[], depth: number) => {
    items.forEach((item, i) => {
      rows.push({ id: item.id, block: item, depth, label: itemLabel(depth, depth === 0 ? ++top : i + 1) });
      walk(item.children, depth + 1);
    });
  };
  for (const b of blocks) {
    if (b.type === "item") walk([b], 0);
    else rows.push({ id: b.id, block: b, depth: 0, label: "" });
  }
  return rows;
}

/** The label of one item, by id: "2.", "b.". Undefined when no such item. */
export function labelOf(blocks: readonly PaperBlock[], id: string): string | undefined {
  return paperRows(blocks).find((r) => r.id === id)?.label;
}
