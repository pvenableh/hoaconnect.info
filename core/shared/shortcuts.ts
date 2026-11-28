/**
 * Keyboard shortcuts — the pure half of the registry (Apple-platform plan,
 * session 7, H9). Ported from Earnest's `shared/shortcuts.ts`.
 *
 * Before this, ⌘K was the one global key, wired by hand in Spotlight. Now a
 * shortcut is a row: its keys, its words, its menu group. One window listener
 * (`useShortcuts`) runs whichever row matches, and the ⌘/ list is generated
 * from the same rows, so a shortcut cannot exist without appearing in it.
 *
 * This file holds matching and formatting so both are testable without a DOM
 * or a Nuxt context; the live registry is `core/app/composables/useShortcuts.ts`.
 */

/** Menu order from the HIG menu bar: App · File · Edit · View · Go · Help. */
export const SHORTCUT_GROUPS = ["App", "File", "Edit", "View", "Go", "Help"] as const;
export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number];

export interface ShortcutKeys {
  /** `KeyboardEvent.key`, lowercase: 'k', '/', ','. */
  key: string;
  /** ⌘ on a Mac, Ctrl elsewhere. Either is accepted on any platform. */
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export interface ShortcutDef extends ShortcutKeys {
  id: string;
  /** "New…" — what the list shows. Title Case, it names an action. */
  label: string;
  group: ShortcutGroup;
  /**
   * Fire while focus is in a text field. Defaults to true for ⌘ chords (they
   * type nothing) and false for bare keys (they would eat the letter).
   */
  inFields?: boolean;
}

type KeyEventLike = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

/** Does this key event press exactly these keys? Extra modifiers fail it. */
export function matchesKeys(e: KeyEventLike, k: ShortcutKeys): boolean {
  const mod = e.metaKey || e.ctrlKey;
  if (mod !== !!k.mod) return false;
  if (e.altKey !== !!k.alt) return false;
  // Shift is only checked when it changes nothing about the key: '?' arrives
  // already shifted, and '/' needs Shift on some layouts, so a row asking for
  // a symbol does not also say shift.
  if (k.shift !== undefined && e.shiftKey !== k.shift) return false;
  if (k.shift === undefined && e.shiftKey && /^[a-z]$/.test(k.key)) return false;
  return (e.key ?? "").toLowerCase() === k.key;
}

/** The first row these keys run, honouring `inFields`. */
export function findShortcut<T extends ShortcutDef>(
  e: KeyEventLike,
  rows: readonly T[],
  inField: boolean,
): T | undefined {
  return rows.find((r) => {
    if (!matchesKeys(e, r)) return false;
    const allowed = r.inFields ?? !!r.mod;
    return !inField || allowed;
  });
}

const KEY_GLYPH: Record<string, string> = {
  ",": ",",
  "/": "/",
  escape: "Esc",
  // U+FE0E asks for the text glyph: without it Android and some Windows fonts
  // draw ↩ as a blue emoji tile.
  enter: "↩\uFE0E",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
};

/**
 * The keys as a person reads them, one string per key cap:
 * Mac `['⌘', 'K']`, elsewhere `['Ctrl', 'K']`.
 */
export function keyCaps(k: ShortcutKeys, mac: boolean): string[] {
  const caps: string[] = [];
  if (k.mod) caps.push(mac ? "⌘" : "Ctrl");
  if (k.alt) caps.push(mac ? "⌥" : "Alt");
  if (k.shift) caps.push(mac ? "⇧" : "Shift");
  caps.push(KEY_GLYPH[k.key] ?? k.key.toUpperCase());
  return caps;
}

/**
 * The rows a person can use right now, as the list shows them: one per key
 * combination, the one that runs (the newest registered), in registration order.
 */
export function liveRows<T extends ShortcutDef & { when?: () => boolean }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return [...rows]
    .reverse()
    .filter((r) => r.when?.() ?? true)
    .filter((r) => {
      const k = keyCaps(r, true).join("+");
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .reverse();
}

/** Rows grouped in menu order, empty groups dropped — the ⌘/ list's shape. */
export function groupShortcuts<T extends ShortcutDef>(rows: readonly T[]): { group: ShortcutGroup; rows: T[] }[] {
  return SHORTCUT_GROUPS.map((group) => ({ group, rows: rows.filter((r) => r.group === group) })).filter(
    (g) => g.rows.length,
  );
}
