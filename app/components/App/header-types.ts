/** Shared shapes for the calm-shell header primitives (spec-calm-shell §4). */

export interface HeaderMoreItem {
  label: string;
  icon?: string;
  to?: string;
  onSelect?: () => void;
  testid?: string;
  /** Rendered in the destructive colour. */
  danger?: boolean;
  disabled?: boolean;
  /** The press spends AI credits: the row carries the mark. */
  spendsAi?: boolean;
  /** Moves the focus itself once the menu has closed, instead of the ⋯ taking it back. */
  focusAfter?: () => void;
}

export interface SplitItem {
  label: string;
  icon?: string;
  to?: string;
  onSelect?: () => void;
  testid?: string;
  description?: string;
}

export interface Fact {
  value: string | number;
  noun: string;
  to?: string;
  tone?: "warn" | "bad";
}

export interface TabLineItem {
  /** Stable id; modelValue holds it. */
  value: string;
  label: string;
  /** Plain muted number, hidden at 0, never a badge. */
  count?: number;
  /** When set the tab navigates (route tabs); otherwise it only emits. */
  to?: string;
  disabled?: boolean;
}

/**
 * A record's one verb (docs/plan-ux-rollout.md W5.4, 2.9 "Records"): Reply,
 * Record payment, Mark done. In a slide-over it leads the header's actions; on
 * a phone record page it is pinned above the tab bar with the record's ⋯.
 */
export interface RecordVerb {
  label: string;
  icon?: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Working: a spinner, and the verb cannot be pressed again. */
  busy?: boolean;
  testid?: string;
}

/** One choice in AppStatusPicker: the word, and the colour of its dot. */
export interface StatusOption {
  value: string;
  label: string;
  /** What choosing it does ("Approve"), where a status is a move: the menu writes this, with `label` after it. */
  action?: string;
  tone: "neutral" | "good" | "warn" | "bad" | "info" | "violet";
}
