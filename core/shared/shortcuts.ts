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

/**
 * A list's keys at the desk (docs/plan-ux-rollout.md W5.5): j and k move
 * between rows, Enter opens one, x selects it, / goes to the list's search,
 * Escape closes the open record. Bare keys, so never while typing in a field
 * (`inFields` stays false). `AppResourceIndex` registers them while it is on
 * screen at the desk; the ⌘/ list shows them from these rows.
 */
export const LIST_KEYS = {
  next: { id: "list-next", key: "j", label: "Next Row", group: "Go" },
  prev: { id: "list-prev", key: "k", label: "Previous Row", group: "Go" },
  open: { id: "list-open", key: "enter", label: "Open Row", group: "Go" },
  close: { id: "list-close", key: "escape", label: "Close Record", group: "Go" },
  select: { id: "list-select", key: "x", label: "Select Row", group: "Edit" },
  search: { id: "list-search", key: "/", label: "Search the List", group: "Edit" },
} as const satisfies Record<string, ShortcutDef>;

/**
 * The row j or k lands on: the next or previous one, held at the ends; with
 * no current row, j starts at the top and k at the bottom. -1 for no rows.
 */
export function stepRow(current: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return dir > 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + dir));
}

/**
 * A request's keys at the desk (docs/plan-ux-rollout.md W7.5): r goes to the
 * pinned Reply, a opens the Assign sheet, c closes the request (instant, with
 * Undo). Staff only; bare keys, so never while typing (`inFields` false).
 * `RequestsRequestDetail` registers them while a staff request is on screen:
 * the admin and manage request pages, and the slide-over's `RequestPanel`.
 */
export const REQUEST_KEYS = {
  reply: { id: "request-reply", key: "r", label: "Reply", group: "Edit" },
  assign: { id: "request-assign", key: "a", label: "Assign…", group: "Edit" },
  close: { id: "request-close", key: "c", label: "Close Request", group: "Edit" },
} as const satisfies Record<string, ShortcutDef>;
