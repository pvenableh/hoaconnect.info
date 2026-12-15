/**
 * Callouts (docs/plan-meeting-papers.md §2, §4): making one, and the row
 * operations the editor's keys and buttons call. Pure and immutable like edit.ts:
 * every call takes a callout and returns a new one, or says why it refused.
 */
import { PAPER_LIMITS, newBlockId, type CalloutBlock, type CalloutKind, type DecisionRow, type PaperBlock } from "./blocks";
import { cloneBlocks, type EditResult, type IdFn } from "./edit";
import { motionRow, parseMotion } from "./motion";

export const CALLOUT_LABEL: Record<CalloutKind, string> = {
  decisions: "Decisions",
  actions: "Action items",
  figures: "Key figures",
  note: "Note",
};

/** The fields each kind's rows hold, in column order: the editor and the tests read the same list. */
export const ROW_FIELDS = {
  decisions: ["decision", "movedBy", "seconded", "result", "tally"],
  actions: ["action", "owner", "due"],
  figures: ["label", "value"],
} as const;

export type RowKind = Exclude<CalloutKind, "note">;
type AnyRow = Record<string, any> & { id: string };

export type CalloutResult = { ok: true; callout: CalloutBlock; focus: string | null } | { ok: false; reason: string };
const refuse = (reason: string): CalloutResult => ({ ok: false, reason });

export function blankRow(kind: RowKind, newId: IdFn = newBlockId): AnyRow {
  if (kind === "decisions") return { id: newId(), decision: "", movedBy: "", seconded: "", result: null };
  if (kind === "actions") return { id: newId(), action: "", owner: "", due: "" };
  return { id: newId(), label: "", value: "" };
}

/** A new callout of one kind: a table starts with one empty row to type into. */
export function blankCallout(kind: CalloutKind, newId: IdFn = newBlockId): CalloutBlock {
  const id = newId();
  if (kind === "note") return { id, type: "callout", kind, text: "" };
  return { id, type: "callout", kind, rows: [blankRow(kind, newId)] } as CalloutBlock;
}

const rowsOf = (c: CalloutBlock): AnyRow[] | null => (c.kind === "note" ? null : (c.rows as AnyRow[]));
const copy = (c: CalloutBlock): CalloutBlock => cloneBlocks([c])[0] as CalloutBlock;

/** Add an empty row after `afterId` (the end with null). */
export function addRow(c: CalloutBlock, afterId: string | null, newId: IdFn = newBlockId): CalloutResult {
  const next = copy(c);
  const rows = rowsOf(next);
  if (!rows) return refuse("A note has no rows.");
  if (rows.length >= PAPER_LIMITS.rows) return refuse(`A callout holds at most ${PAPER_LIMITS.rows} rows.`);
  const row = blankRow(next.kind as RowKind, newId);
  const at = afterId == null ? rows.length - 1 : rows.findIndex((r) => r.id === afterId);
  if (afterId != null && at < 0) return refuse("That row is gone.");
  rows.splice(at + 1, 0, row);
  return { ok: true, callout: next, focus: row.id };
}

/** Remove a row. Focus goes to the row before it, else the one after; null when none is left. */
export function removeRow(c: CalloutBlock, rowId: string): CalloutResult {
  const next = copy(c);
  const rows = rowsOf(next);
  if (!rows) return refuse("A note has no rows.");
  const at = rows.findIndex((r) => r.id === rowId);
  if (at < 0) return refuse("That row is gone.");
  rows.splice(at, 1);
  return { ok: true, callout: next, focus: rows[at - 1]?.id ?? rows[at]?.id ?? null };
}

/** Swap a row with the one above (-1) or below (1). */
export function moveRow(c: CalloutBlock, rowId: string, dir: -1 | 1): CalloutResult {
  const next = copy(c);
  const rows = rowsOf(next);
  if (!rows) return refuse("A note has no rows.");
  const at = rows.findIndex((r) => r.id === rowId);
  if (at < 0) return refuse("That row is gone.");
  const to = at + dir;
  if (to < 0) return refuse("It is already first.");
  if (to >= rows.length) return refuse("It is already last.");
  [rows[at], rows[to]] = [rows[to]!, rows[at]!];
  return { ok: true, callout: next, focus: rowId };
}

/** Change fields of one row. An empty result or tally is removed, not stored blank. */
export function patchRow(c: CalloutBlock, rowId: string, patch: Record<string, unknown>): CalloutBlock {
  const next = copy(c);
  const row = rowsOf(next)?.find((r) => r.id === rowId);
  if (!row) return next;
  for (const [k, v] of Object.entries(patch)) {
    if (k === "id") continue;
    if (k === "tally" && (v === "" || v == null)) delete row.tally;
    else if (k === "result") row.result = v === "" || v == null ? null : v;
    else row[k] = v ?? "";
  }
  return next;
}

/** The callout's own title (optional) or, for a note, its text. */
export function patchCallout(c: CalloutBlock, patch: { title?: string; text?: string }): CalloutBlock {
  const next = copy(c) as CalloutBlock & { text?: string };
  if ("title" in patch) {
    if (patch.title) next.title = patch.title;
    else delete next.title;
  }
  if ("text" in patch && next.kind === "note") next.text = patch.text ?? "";
  return next;
}

/** One reorderable list of a callout's rows: the ids, in order. */
export const rowIds = (c: CalloutBlock): string[] => (rowsOf(c) ?? []).map((r) => r.id);

// ---------------------------------------------------------------------------
// Decisions made from text

export interface MadeDecision {
  blocks: PaperBlock[];
  /** The paragraph's text was turned into the row (it is gone); false when it was kept. */
  replaced: boolean;
  focus: string | null;
  /** The row came from a motion the text spelled out, not just the text. */
  fromMotion: boolean;
}

const topIndex = (blocks: readonly PaperBlock[], id: string) => blocks.findIndex((b) => b.id === id);

/**
 * "Make this a decision" on a paragraph, and the accepted motion offer: a Decisions
 * row built from the paragraph's text (the motion in it when it reads as one). A
 * Decisions callout right after the paragraph, or right before it, takes the row;
 * otherwise a new one is made. A one-line paragraph that fits a cell becomes the
 * row; a longer one is kept, and the row is added beside it for the writer to fill.
 * Returns null when the paragraph is not at the top level.
 */
export function decisionFromParagraph(blocks: readonly PaperBlock[], paragraphId: string, newId: IdFn = newBlockId): MadeDecision | { reason: string } {
  const next = cloneBlocks(blocks);
  const at = topIndex(next, paragraphId);
  const para = next[at];
  if (!para || para.type !== "paragraph") return { reason: "Only a paragraph can become a decision." };

  const motion = parseMotion(para.text);
  const keep = para.text.includes("\n") || para.text.length > PAPER_LIMITS.cell;
  let row: DecisionRow;
  if (motion) row = motionRow(motion, newId());
  else row = { id: newId(), decision: keep ? "" : para.text.trim(), movedBy: "", seconded: "", result: null };
  // A motion spelled out within a longer passage leaves the passage as written.
  const replace = !keep && !!(motion || row.decision);

  const after = next[at + 1];
  const before = next[at - 1];
  const host = after?.type === "callout" && after.kind === "decisions" ? after : before?.type === "callout" && before.kind === "decisions" ? before : null;
  if (host && host.kind === "decisions") {
    if (host.rows.length >= PAPER_LIMITS.rows) return { reason: `A callout holds at most ${PAPER_LIMITS.rows} rows.` };
    // A blank row left to be typed into is filled rather than followed.
    const blank = host.rows.find((r) => !r.decision && !r.movedBy && !r.seconded && !r.result);
    if (blank && host === after) host.rows.splice(host.rows.indexOf(blank), 1, row);
    else if (host === after) host.rows.unshift(row);
    else host.rows.push(row);
    if (replace) next.splice(at, 1);
    return { blocks: next, replaced: replace, focus: row.id, fromMotion: !!motion };
  }
  const callout: CalloutBlock = { id: newId(), type: "callout", kind: "decisions", rows: [row] };
  if (replace) next.splice(at, 1, callout);
  else next.splice(at + 1, 0, callout);
  return { blocks: next, replaced: replace, focus: row.id, fromMotion: !!motion };
}

/** Swap in a changed block of the same place (a callout edited as a whole). */
export function replaceBlock(blocks: readonly PaperBlock[], id: string, block: PaperBlock): EditResult {
  const next = cloneBlocks(blocks);
  const at = topIndex(next, id);
  if (at < 0) return { ok: false, reason: "That block is gone." };
  next[at] = block;
  return { ok: true, blocks: next, focus: null };
}
