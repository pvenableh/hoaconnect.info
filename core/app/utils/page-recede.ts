/**
 * The page recede's shared half: who owns the Nuxt root, and how it is pinned
 * while it recedes. Used by AppBottomSheet (scale 0.94, rounded top, follows a
 * drag) and the Assistant (scale 0.97 and a light blur behind a centred sheet,
 * or the bottom sheet's pose on a phone). Each draws its own pose; this keeps
 * one owner at a time, so two surfaces never fight over `#__nuxt`.
 *
 * WHAT RECEDES: `#__nuxt`, the Nuxt root. A receding surface is teleported to
 * <body>, a sibling of it, so it never scales with the page.
 *
 * WHY THE ROOT IS PINNED: a transform (or a filter) makes the root the
 * containing block of every `position: fixed` descendant (the tab bar, the
 * dock). With the window scrolled, those would jump to the top/bottom of the
 * whole document. So for as long as it recedes, the root becomes a
 * viewport-sized fixed box (overflow hidden) and its children are shifted up
 * by the scroll offset with `top` (not a transform, which would capture the
 * fixed bars again). The page looks the same, its fixed bars stay put, the
 * window cannot scroll behind the surface, and the scroll position is restored
 * when the inline styles go.
 */

export const recedeState: {
  owner: symbol | null;
  scroll: number;
  closing: ReturnType<typeof setTimeout> | null;
  shifted: HTMLElement[];
} = { owner: null, scroll: 0, closing: null, shifted: [] };

/** Every inline property a recede may write on the root. */
const ROOT_PROPS = [
  "position",
  "inset",
  "overflow",
  "transform",
  "transform-origin",
  "border-radius",
  "filter",
  "transition",
  "will-change",
] as const;

export function recedeRoot(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.getElementById("__nuxt");
}

/**
 * Take the root for `owner`. Returns it, already pinned at rest, or null when
 * another surface owns it and is not leaving (a surface under this one). A
 * previous owner that is still leaving is taken over mid-flight, as it is.
 * The caller applies its first (rest) pose with no transition, commits it, then
 * transitions to its receded pose.
 */
export function pinRoot(owner: symbol, origin = "50% 0"): { root: HTMLElement; fresh: boolean } | null {
  const root = recedeRoot();
  if (!root) return null;
  if (recedeState.owner && !recedeState.closing) return null;
  let fresh = false;
  if (recedeState.closing) {
    clearTimeout(recedeState.closing);
    recedeState.closing = null;
  } else {
    fresh = true;
    recedeState.scroll = window.scrollY || 0;
    root.style.position = "fixed";
    root.style.inset = "0";
    root.style.overflow = "hidden";
    root.style.willChange = "transform";
    recedeState.shifted = [...root.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
    for (const child of recedeState.shifted) {
      child.style.position = "relative";
      child.style.top = `${-recedeState.scroll}px`;
    }
  }
  root.style.transformOrigin = origin;
  recedeState.owner = owner;
  return { root, fresh };
}

/** Drop every inline style a recede wrote and give the window its scroll back. */
export function releaseRoot() {
  const root = recedeRoot();
  if (recedeState.closing) clearTimeout(recedeState.closing);
  recedeState.closing = null;
  if (root) for (const prop of ROOT_PROPS) root.style.removeProperty(prop);
  for (const child of recedeState.shifted) {
    child.style.removeProperty("position");
    child.style.removeProperty("top");
  }
  recedeState.shifted = [];
  // Instant: <html> scrolls smoothly, and the page would visibly glide down
  // from the top to where it was, after the surface had gone.
  if (recedeState.scroll > 0) window.scrollTo({ top: recedeState.scroll, behavior: "instant" });
  recedeState.scroll = 0;
  recedeState.owner = null;
}

/** Release after `ms` (the bring-forward transition). A timeout, not
 *  transitionend: that never fires in a background tab. */
export function releaseRootAfter(ms: number) {
  if (recedeState.closing) clearTimeout(recedeState.closing);
  recedeState.closing = setTimeout(releaseRoot, ms + 20);
}
