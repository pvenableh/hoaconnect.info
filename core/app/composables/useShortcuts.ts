/**
 * The live shortcut registry (Apple-platform plan, session 7). Rows and
 * matching are in `core/shared/shortcuts.ts`; this file holds the module-scope
 * list, the one window listener, and the ⌘/ list's open state.
 *
 * A component adds its keys with `useShortcuts([...])`; they leave when it
 * unmounts. The app-wide set is registered once, by `App/KeyboardShortcuts.vue`
 * in the workspace layout. Rows registered later win a tie, so a page can lend
 * a key a local meaning while it is on screen.
 *
 * Keys a surface owns while it is open (a sheet's ⌘↩ and Escape, Spotlight's
 * arrows) stay with that surface: they are not app-wide and are not rows.
 */
import { findShortcut, type ShortcutDef } from "#core/shared/shortcuts";

export interface Shortcut extends ShortcutDef {
  run: (e: KeyboardEvent) => void;
  /** Leave the key to the browser (and out of the list) while this is false. */
  when?: () => boolean;
  /**
   * Listed, but take this press only when it is for this row: false leaves
   * the event alone (not prevented, not run). For a bare key that also means
   * something to whatever has focus, such as Enter on a button (W5.5).
   */
  claim?: (e: KeyboardEvent) => boolean;
}

// Module scope, written on the client only (the listener and `useShortcuts`
// both return early on the server), so no request ever shares it.
const rows = shallowRef<Shortcut[]>([]);

/** Every registered row, newest last. Read-only to callers. */
export const registeredShortcuts = readonly(rows);

/** The ⌘/ list's open state. */
export function useShortcutsSheet() {
  const isOpen = useState<boolean>("shortcutsSheetOpen", () => false);
  return {
    isOpen,
    open: () => (isOpen.value = true),
    close: () => (isOpen.value = false),
    toggle: () => (isOpen.value = !isOpen.value),
  };
}

/** Add rows outside a component. Returns the undo. */
export function registerShortcuts(list: Shortcut[]): () => void {
  rows.value = [...rows.value, ...list];
  return () => {
    rows.value = rows.value.filter((r) => !list.includes(r));
  };
}

/** Add rows for the life of the calling component. */
export function useShortcuts(list: Shortcut[]) {
  if (!import.meta.client) return;
  let undo: (() => void) | undefined;
  onMounted(() => {
    undo = registerShortcuts(list);
  });
  onBeforeUnmount(() => undo?.());
}

function inTextField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName !== "INPUT") return false;
  const type = (el as HTMLInputElement).type;
  return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(type);
}

let installed = false;

/** The single window listener. Idempotent; returns the uninstall. */
export function installShortcutListener(): () => void {
  if (!import.meta.client || installed) return () => {};
  installed = true;

  const handler = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const live = rows.value.filter((r) => r.when?.() ?? true);
    // Newest first, so a page's row beats the app-wide one for the same keys.
    const hit = findShortcut(e, [...live].reverse(), inTextField(e.target));
    if (!hit || (hit.claim && !hit.claim(e))) return;
    e.preventDefault();
    hit.run(e);
  };

  window.addEventListener("keydown", handler);
  return () => {
    window.removeEventListener("keydown", handler);
    installed = false;
  };
}

/** ⌘ glyphs on Apple platforms, Ctrl elsewhere. SSR says Ctrl (the neutral form). */
export function isMacPlatform(): boolean {
  if (!import.meta.client) return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const p = nav.userAgentData?.platform || navigator.platform || navigator.userAgent;
  return /mac|iphone|ipad|ipod/i.test(p);
}
