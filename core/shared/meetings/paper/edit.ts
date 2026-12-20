/**
 * Editing a paper's blocks (docs/plan-meeting-papers.md §3): the operations the
 * editor's keys and buttons call. Add after, split, nest, un-nest, remove, move,
 * reorder, and the starting points. Pure and immutable: every call takes blocks
 * and returns new ones, or says why it refused. Items nest three levels at most
 * (PAPER_LIMITS.depth); an item carries its children wherever it goes.
 *
 * Every result names `focus`: the block id the caret belongs in afterwards (null
 * when nothing is left), so keyboard focus lands where a writer expects.
 */
import { PAPER_LIMITS, newBlockId, normalizeBlocks, type ItemBlock, type PaperBlock } from "./blocks";

export type EditResult = { ok: true; blocks: PaperBlock[]; focus: string | null } | { ok: false; reason: string };
export type IdFn = () => string;

const refuse = (reason: string): EditResult => ({ ok: false, reason });
export const NEST_LIMIT_REASON = `Items nest ${PAPER_LIMITS.depth} levels at most.`;

/** A deep copy: blocks are plain data, and this works on Vue's reactive proxies too. */
export const cloneBlocks = (blocks: readonly PaperBlock[]): PaperBlock[] => JSON.parse(JSON.stringify(blocks));

export function blankItem(id: IdFn = newBlockId, text = ""): ItemBlock {
  return { id: id(), type: "item", text, children: [] };
}

/** How many levels an item and its descendants take: a lone item is 1. */
export function itemHeight(item: ItemBlock): number {
  return 1 + item.children.reduce((n, c) => Math.max(n, itemHeight(c)), 0);
}

/** Every block, nested items included. */
export function countBlocks(blocks: readonly PaperBlock[]): number {
  const walk = (items: readonly ItemBlock[]): number => items.reduce((n, i) => n + 1 + walk(i.children), 0);
  return blocks.reduce((n, b) => n + (b.type === "item" ? 1 + walk(b.children) : 1), 0);
}

interface Loc {
  /** The list the block sits in: the paper's top level, or an item's children. */
  list: PaperBlock[] | ItemBlock[];
  index: number;
  parent: ItemBlock | null;
  /** 1 for the top level, 2 and 3 below. */
  depth: number;
  block: PaperBlock;
}

function locate(blocks: PaperBlock[], id: string): Loc | null {
  const inItems = (items: ItemBlock[], parent: ItemBlock | null, depth: number): Loc | null => {
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      if (it.id === id) return { list: items, index: i, parent, depth, block: it };
      const hit = inItems(it.children, it, depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.id === id) return { list: blocks, index: i, parent: null, depth: 1, block: b };
    if (b.type === "item") {
      const hit = inItems(b.children, b, 2);
      if (hit) return hit;
    }
  }
  return null;
}

const asList = (l: Loc) => l.list as PaperBlock[];

/** The block and its place, for the editor's checks (depth 1 is the top level). */
export function depthOf(blocks: readonly PaperBlock[], id: string): number | null {
  return locate(cloneBlocks(blocks), id)?.depth ?? null;
}

/** Ids a caret can live in, in reading order: section titles, items at every depth, paragraphs. */
export function focusOrder(blocks: readonly PaperBlock[]): string[] {
  const out: string[] = [];
  const walk = (items: readonly ItemBlock[]) => {
    for (const i of items) {
      out.push(i.id);
      walk(i.children);
    }
  };
  for (const b of blocks) {
    if (b.type === "item") walk([b]);
    else if (b.type !== "callout") out.push(b.id);
  }
  return out;
}

/** The block before (-1) or after (1) in reading order, or null at the ends. */
export function neighborOf(blocks: readonly PaperBlock[], id: string, dir: -1 | 1): string | null {
  const order = focusOrder(blocks);
  const at = order.indexOf(id);
  if (at < 0) return null;
  return order[at + dir] ?? null;
}

/** Change fields of one block (text, title, details). Never touches children. */
export function patchBlock(blocks: readonly PaperBlock[], id: string, patch: Record<string, unknown>): PaperBlock[] {
  const next = cloneBlocks(blocks);
  const hit = locate(next, id);
  if (!hit) return next;
  const target = hit.block as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (k === "id" || k === "type" || k === "children") continue;
    if (v === undefined || v === "" || v === null) delete target[k];
    else target[k] = v;
  }
  // Text fields are kept even when empty: a draft line is allowed to be blank.
  for (const k of ["text", "title"]) if (k in patch && patch[k] === "") target[k] = "";
  return next;
}

/**
 * Insert a block after `afterId`, beside it: an item after an item (same level),
 * anything after a top-level block. With no `afterId` it goes at the end.
 * An item takes the place after the item's own subtree.
 */
export function addAfter(blocks: readonly PaperBlock[], afterId: string | null, block: PaperBlock): EditResult {
  if (countBlocks(blocks) + 1 + (block.type === "item" ? countBlocks(block.children) : 0) > PAPER_LIMITS.blocks) return refuse(`A paper holds at most ${PAPER_LIMITS.blocks} blocks.`);
  const next = cloneBlocks(blocks);
  if (afterId == null) {
    next.push(block);
    return { ok: true, blocks: next, focus: block.id };
  }
  const at = locate(next, afterId);
  if (!at) return refuse("That line is gone.");
  if (at.parent && block.type !== "item") return refuse("Only items go under an item.");
  asList(at).splice(at.index + 1, 0, block);
  return { ok: true, blocks: next, focus: block.id };
}

/**
 * Enter in the middle of an item: the text after the caret moves to a new item
 * after it. At the end, the new item is empty.
 */
export function splitItem(blocks: readonly PaperBlock[], id: string, caret: number, newId: IdFn = newBlockId): EditResult {
  const probe = locate(cloneBlocks(blocks), id);
  if (!probe || (probe.block.type !== "item" && probe.block.type !== "section")) return refuse("That line is gone.");
  const isSection = probe.block.type === "section";
  const text = isSection ? (probe.block as { title: string }).title : (probe.block as ItemBlock).text;
  const at = Math.max(0, Math.min(caret, text.length));
  const head = text.slice(0, at).replace(/\s+$/, "");
  const tail = text.slice(at).replace(/^\s+/, "");
  const fresh = blankItem(newId, tail);
  const added = addAfter(blocks, id, fresh);
  if (!added.ok) return added;
  return { ok: true, blocks: patchBlock(added.blocks, id, isSection ? { title: head === "" ? "" : head } : { text: head }), focus: fresh.id };
}

/** Tab: the item (and its children) becomes the last child of the item above it. */
export function nest(blocks: readonly PaperBlock[], id: string): EditResult {
  const next = cloneBlocks(blocks);
  const at = locate(next, id);
  if (!at || at.block.type !== "item") return refuse("Only items nest.");
  const above = at.index > 0 ? asList(at)[at.index - 1] : null;
  if (!above || above.type !== "item") return refuse("There is no item above to nest under.");
  // Moving under `above` puts the item one level deeper, its children with it.
  if (at.depth + itemHeight(at.block) > PAPER_LIMITS.depth) return refuse(NEST_LIMIT_REASON);
  asList(at).splice(at.index, 1);
  above.children.push(at.block);
  return { ok: true, blocks: next, focus: id };
}

/**
 * Shift+Tab: the item moves out, to sit after its parent. The items that came
 * after it under that parent follow it as its children when they fit within the
 * limit, so the reading order is unchanged; when they would not fit they stay.
 */
export function unnest(blocks: readonly PaperBlock[], id: string): EditResult {
  const next = cloneBlocks(blocks);
  const at = locate(next, id);
  if (!at || at.block.type !== "item") return refuse("Only items nest.");
  const parent = at.parent;
  if (!parent) return refuse("It is already at the left edge.");
  const item = at.block;
  const siblings = parent.children;
  const after = siblings.slice(at.index + 1);
  // As children of the item, the followers sit at the item's old depth.
  const fits = after.every((s) => at.depth + itemHeight(s) <= PAPER_LIMITS.depth + 1);
  siblings.splice(at.index, siblings.length - at.index);
  if (fits) item.children.push(...after);
  else siblings.push(...after);
  const home = locate(next, parent.id)!;
  asList(home).splice(home.index + 1, 0, item);
  return { ok: true, blocks: next, focus: id };
}

/**
 * Remove a block. An item's children are not lost: they take its place. Focus
 * goes to the line before it, else the one after.
 */
export function removeBlock(blocks: readonly PaperBlock[], id: string): EditResult {
  const order = focusOrder(blocks);
  const next = cloneBlocks(blocks);
  const at = locate(next, id);
  if (!at) return refuse("That line is gone.");
  const promoted = at.block.type === "item" ? at.block.children : [];
  asList(at).splice(at.index, 1, ...promoted);
  const i = order.indexOf(id);
  const focus = i < 0 ? null : (order[i - 1] ?? order[i + 1] ?? null);
  // Promoted children are next in line; they are not "after" the removed item for focus.
  return { ok: true, blocks: next, focus: focus && locate(next, focus) ? focus : promoted[0]?.id ?? null };
}

/** Alt+arrow: swap with the sibling above (-1) or below (1), taking children along. */
export function moveBlock(blocks: readonly PaperBlock[], id: string, dir: -1 | 1): EditResult {
  const next = cloneBlocks(blocks);
  const at = locate(next, id);
  if (!at) return refuse("That line is gone.");
  const to = at.index + dir;
  const list = asList(at);
  if (to < 0) return refuse("It is already first.");
  if (to >= list.length) return refuse("It is already last.");
  [list[at.index], list[to]] = [list[to]!, list[at.index]!];
  return { ok: true, blocks: next, focus: id };
}

/** A drag: put one list in a new order. `parentId` null is the top level. The same blocks must come back. */
export function reorderList(blocks: readonly PaperBlock[], parentId: string | null, order: readonly string[]): EditResult {
  const next = cloneBlocks(blocks);
  const holder = parentId == null ? null : locate(next, parentId)?.block;
  if (parentId != null && holder?.type !== "item") return refuse("That line is gone.");
  const list = parentId == null ? next : (holder as ItemBlock).children;
  const byId = new Map((list as PaperBlock[]).map((b) => [b.id, b]));
  if (order.length !== byId.size || order.some((id) => !byId.has(id))) return refuse("The list changed under the drag.");
  const sorted = order.map((id) => byId.get(id)!);
  if (parentId == null) next.splice(0, next.length, ...sorted);
  else (holder as ItemBlock).children.splice(0, list.length, ...(sorted as ItemBlock[]));
  return { ok: true, blocks: next, focus: null };
}

/** Whether Tab can nest the item now, and Shift+Tab un-nest it: for disabling the buttons. */
export function canNest(blocks: readonly PaperBlock[], id: string): boolean {
  return nest(blocks, id).ok;
}
export function canUnnest(blocks: readonly PaperBlock[], id: string): boolean {
  return unnest(blocks, id).ok;
}

/** The same blocks under new ids, for a paper copied from another meeting. Details are kept; the past-minutes link and the link to a board approval are not. */
export function withFreshIds(blocks: readonly PaperBlock[], newId?: IdFn): PaperBlock[] {
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === "object") {
      const { id: _id, minutesMeeting: _m, approval: _a, ...rest } = v as Record<string, unknown>;
      return Object.fromEntries(Object.entries(rest).map(([k, x]) => [k, strip(x)]));
    }
    return v;
  };
  return normalizeBlocks(strip(blocks), newId ? { newId } : {});
}

/** "Review and approval of past minutes" and its likes: the line that may link to earlier minutes. */
export function isPastMinutesItem(text: string): boolean {
  return /\bminutes\b/i.test(text) && /\b(approv\w*|review\w*|past|previous|prior|last|reading)\b/i.test(text);
}

const isBlankBlock = (b: PaperBlock): boolean =>
  (b.type === "item" && !b.text && !b.children.length) || (b.type === "section" && !b.title) || (b.type === "paragraph" && !b.text);

/**
 * Put a run of blocks (a paste) into the paper at the top level, after the top-level
 * block that holds `afterId` (the end with null). A blank line the caret was in is
 * replaced rather than left behind. Refuses past the block limit, naming the count.
 */
export function insertBlocks(blocks: readonly PaperBlock[], afterId: string | null, incoming: readonly PaperBlock[]): EditResult {
  if (!incoming.length) return refuse("There is nothing to add.");
  const have = countBlocks(blocks);
  const add = countBlocks(incoming);
  if (have + add > PAPER_LIMITS.blocks) return refuse(`A paper holds at most ${PAPER_LIMITS.blocks} blocks. This one has ${have} and the paste adds ${add}.`);
  const next = cloneBlocks(blocks);
  const fresh = cloneBlocks(incoming);
  let at = next.length;
  if (afterId != null) {
    const hit = next.findIndex((b) => b.id === afterId || (b.type === "item" && locate([b], afterId) !== null));
    if (hit >= 0) at = hit + 1;
    const anchor = next[hit];
    if (hit >= 0 && anchor && anchor.id === afterId && isBlankBlock(anchor)) {
      next.splice(hit, 1, ...fresh);
      return { ok: true, blocks: next, focus: lastFocusable(fresh) };
    }
  }
  next.splice(at, 0, ...fresh);
  return { ok: true, blocks: next, focus: lastFocusable(fresh) };
}

/** The last block a caret can live in, so focus lands at the end of what was added. */
function lastFocusable(blocks: readonly PaperBlock[]): string | null {
  const order = focusOrder(blocks);
  return order[order.length - 1] ?? null;
}
