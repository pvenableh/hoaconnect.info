/**
 * What the meeting paper editor's rows share (docs/plan-meeting-papers.md §3):
 * the editor provides it, its recursive rows inject it. One object, so a row at
 * any depth reaches the same operations without a prop chain.
 */
import type { ComputedRef, InjectionKey, Ref } from "vue";
import type { PaperBlock, PaperKind } from "#core/shared/meetings/paper/blocks";

export type PaperAction = "nest" | "unnest" | "up" | "down" | "remove" | "add-after";

export interface PaperEditorCtx {
  kind: PaperKind;
  blocks: ComputedRef<PaperBlock[]>;
  /** Row labels by block id: "1.", "a.", "•". */
  labels: ComputedRef<Map<string, string>>;
  disabled: ComputedRef<boolean>;
  /** The block the writer last had the caret in: its toolbar shows. */
  activeId: Ref<string | null>;
  detailsOpen: Ref<ReadonlySet<string>>;
  /** The most recent earlier meeting with minutes, offered as a link on the past-minutes line. */
  pastMinutes: ComputedRef<{ id: string; label: string } | null>;
  /** A key pressed in a block's text field. */
  onKey(e: KeyboardEvent, block: PaperBlock): void;
  /** Alt+arrows from anywhere in a row. */
  onRowKey(e: KeyboardEvent, block: PaperBlock): void;
  onFocus(id: string): void;
  setText(id: string, field: "text" | "title", value: string): void;
  setDetail(id: string, patch: Record<string, unknown>): void;
  toggleDetails(id: string): void;
  run(action: PaperAction, id: string): void;
  can(action: "nest" | "unnest" | "up" | "down", id: string): boolean;
  reorder(parentId: string | null, ids: string[]): void;
  /** Names to pick from for an owner, a mover or a seconder (the roster); free text is always allowed. */
  roster: ComputedRef<string[]>;
  /** The id of the list the roster options sit in. */
  rosterListId: string;
  /** A callout edited as a whole: its replacement, same place. */
  setBlock(id: string, block: PaperBlock): void;
  /** A notice in the editor's status line (a refusal, a result). */
  say(text: string): void;
  /** "Make this a decision" on a paragraph; also what accepting a motion offer does. */
  makeDecision(id: string): void;
}

export const PAPER_EDITOR: InjectionKey<PaperEditorCtx> = Symbol("meeting-paper-editor");
