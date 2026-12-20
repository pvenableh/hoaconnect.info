/**
 * Board motions in a meeting's papers (docs/spec-decision-track.md, slice 2).
 *
 * A motion is an AGENDA item under a "Motions" section, and, once voted, a row
 * in the MINUTES' Decisions callout. Both carry `approval`, the id of the board
 * approval, so the routes find, move, replace and remove them by id and a motion
 * is never typed twice. Pure and immutable: blocks in, blocks out.
 */
import { PAPER_LIMITS, newBlockId, type DecisionResult, type DecisionRow, type DecisionsCallout, type ItemBlock, type PaperBlock, type SectionBlock } from "./blocks";

export const MOTIONS_TITLE = "Motions";
export const DECISIONS_TITLE = "Decisions";

type IdFn = () => string;
const clone = (blocks: readonly PaperBlock[]): PaperBlock[] => JSON.parse(JSON.stringify(blocks));
const isMotionsSection = (b: PaperBlock): b is SectionBlock => b.type === "section" && b.title.trim().toLowerCase() === MOTIONS_TITLE.toLowerCase();

const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…`);

/** True when the agenda already holds the motion of `approvalId`. */
export function hasMotionItem(blocks: readonly PaperBlock[], approvalId: string): boolean {
  const walk = (items: readonly ItemBlock[]): boolean => items.some((i) => i.approval === approvalId || walk(i.children));
  return walk(blocks.filter((b): b is ItemBlock => b.type === "item"));
}

/**
 * The agenda with the motion's item under "Motions" (the section is made when
 * there is none), replacing the item already there for this approval so a
 * second call changes nothing. `text` is the motion; `note` the decision it follows.
 */
export function withMotionItem(
  blocks: readonly PaperBlock[],
  motion: { approvalId: string; text: string; note?: string | null; presenter?: string | null },
  newId: IdFn = newBlockId
): PaperBlock[] {
  const out = removeMotionItem(blocks, motion.approvalId, { keepSection: true });
  const item: ItemBlock = { id: newId(), type: "item", text: clip(motion.text.replace(/\s+/g, " ").trim(), PAPER_LIMITS.itemText), approval: motion.approvalId, children: [] };
  if (motion.presenter) item.presenter = clip(motion.presenter, PAPER_LIMITS.presenter);
  if (motion.note) item.note = clip(motion.note, PAPER_LIMITS.note);
  const at = out.findIndex(isMotionsSection);
  if (at < 0) return [...out, { id: newId(), type: "section", title: MOTIONS_TITLE }, item];
  let end = at + 1;
  while (end < out.length && out[end]!.type !== "section") end++;
  out.splice(end, 0, item);
  return out;
}

/** The agenda without the motion's item; an empty "Motions" section it leaves behind goes too. */
export function removeMotionItem(blocks: readonly PaperBlock[], approvalId: string, opts: { keepSection?: boolean } = {}): PaperBlock[] {
  const strip = (items: ItemBlock[]): ItemBlock[] => items.filter((i) => i.approval !== approvalId).map((i) => ({ ...i, children: strip(i.children) }));
  const out = clone(blocks).flatMap((b): PaperBlock[] => (b.type === "item" ? (b.approval === approvalId ? [] : [{ ...b, children: strip(b.children) }]) : [b]));
  if (opts.keepSection) return out;
  // A "Motions" section with nothing under it was made for this motion.
  return out.filter((b, i) => !(isMotionsSection(b) && (i + 1 >= out.length || out[i + 1]!.type === "section")));
}

export interface MinutesDecision {
  approvalId: string;
  /** The motion, then the roll call: one cell, so the PDF and the email print both. */
  motion: string;
  rollCall?: string | null;
  movedBy: string;
  seconded: string;
  result: DecisionResult;
  tally?: string | null;
}

/** "The motion. Yes: A, B. No: C." in one cell (500 characters): the motion is cut before the roll call is. */
export function decisionText(motion: string, rollCall: string | null | undefined): string {
  const roll = rollCall?.trim() ?? "";
  if (!roll) return clip(motion.trim(), PAPER_LIMITS.cell);
  // The motion is a sentence of its own: "…as chosen by the board. Yes: Lee."
  const ended = (m: string) => (/[.!?…]$/.test(m) ? m : `${m}.`);
  const room = PAPER_LIMITS.cell - roll.length - 2;
  return room >= 40 ? `${ended(clip(motion.trim(), room))} ${roll}` : clip(`${ended(motion.trim())} ${roll}`, PAPER_LIMITS.cell);
}

/**
 * The minutes with the decision as a row in the Decisions callout (the first
 * one, or a new one at the end), replacing the row already there for this
 * approval. A callout holds 50 rows: past that this says so by returning null.
 */
export function withDecisionRow(blocks: readonly PaperBlock[], d: MinutesDecision, newId: IdFn = newBlockId): PaperBlock[] | null {
  const out = removeDecisionRow(blocks, d.approvalId);
  const row: DecisionRow = {
    id: newId(),
    decision: decisionText(d.motion, d.rollCall),
    movedBy: clip(d.movedBy, PAPER_LIMITS.cell),
    seconded: clip(d.seconded, PAPER_LIMITS.cell),
    result: d.result,
    approval: d.approvalId,
  };
  if (d.tally) row.tally = clip(d.tally, PAPER_LIMITS.tally);
  const callout = out.find((b): b is DecisionsCallout => b.type === "callout" && b.kind === "decisions");
  if (callout) {
    if (callout.rows.length >= PAPER_LIMITS.rows) return null;
    callout.rows.push(row);
    return out;
  }
  return [...out, { id: newId(), type: "callout", kind: "decisions", title: DECISIONS_TITLE, rows: [row] }];
}

/** The minutes without the approval's row. */
export function removeDecisionRow(blocks: readonly PaperBlock[], approvalId: string): PaperBlock[] {
  return clone(blocks).map((b) => (b.type === "callout" && b.kind === "decisions" ? { ...b, rows: b.rows.filter((r) => r.approval !== approvalId) } : b));
}

/** Every approval id the paper's rows and items point to. */
export function linkedApprovals(blocks: readonly PaperBlock[]): string[] {
  const ids: string[] = [];
  const walk = (items: readonly ItemBlock[]) => items.forEach((i) => (i.approval && ids.push(i.approval), walk(i.children)));
  for (const b of blocks) {
    if (b.type === "item") (b.approval && ids.push(b.approval), walk(b.children));
    else if (b.type === "callout" && b.kind === "decisions") b.rows.forEach((r) => r.approval && ids.push(r.approval));
  }
  return ids;
}
