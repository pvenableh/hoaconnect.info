/** Shared shapes for the calm-shell header primitives (spec-calm-shell §4). */

export interface HeaderMoreItem {
  label: string;
  icon?: string;
  to?: string;
  onSelect?: () => void;
  testid?: string;
  /** Rendered in the destructive colour. */
  danger?: boolean;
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
