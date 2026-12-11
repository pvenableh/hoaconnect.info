/**
 * useSwipeRow — the pieces behind AppSwipeRow and AppSwipeList
 * (docs/plan-ux-rollout.md 2.3, W0.3).
 *
 * - The action type: at most two per row, each reversible and instant (the
 *   caller shows Undo) or opening a sheet. **Never money**: `money?: never`
 *   makes a money flag a type error, and `checkSwipeActions` drops one at run
 *   time (a money verb is a sheet from the row's ⋯ or the record).
 * - The pure decisions: how far the row follows the finger, and what a release
 *   does (close, reveal a side, or run that side's first action on a long
 *   swipe). They sit on kit-b's `swipeIntent` / `swipeSettle` / `rubberBand`.
 * - The list context: ONE pointerdown listener on the list's root and window
 *   listeners only while a finger is down, however many rows the list has.
 *   Only one row is open at a time. A row with no AppSwipeList above it makes
 *   its own context on its own root.
 *
 * Swiping is for phones only: a touch or pen pointer, a compact width, and not
 * from either edge (the system's back gesture). Mouse and desktop never swipe;
 * every action is in the row's ⋯ menu anyway.
 */
import type { InjectionKey } from "vue";
import { inject, provide } from "vue";
import { cardInEdgeZone, rubberBand, swipeIntent, swipeSettle } from "#core/shared/motion/kit-b";
import { COMPACT_QUERY } from "#core/shared/layout/width-class";

/* ---- the action ----------------------------------------------------------- */

export type SwipeTone = "neutral" | "accent" | "danger";

export interface SwipeAction {
  label: string;
  /** An icon name (`lucide:check`). */
  icon?: string;
  tone?: SwipeTone;
  /** The verb. An instant one should come back with Undo (the caller's toast). */
  run: () => void | Promise<void>;
  /** Present on an instant verb: the caller's Undo. The row never calls it. */
  undo?: () => void;
  /** The verb opens a sheet: the row springs closed and calls `run`. */
  opensSheet?: boolean;
  /** Money never rides a swipe (plan 2.3): no Remind, no Record. */
  money?: never;
}

export type SwipeSide = "leading" | "trailing";

/** Width of one revealed action button. */
export const SWIPE_ACTION_WIDTH = 80;
export const SWIPE_MAX_ACTIONS = 2;
/** A release past this fraction of the row's width runs the side's first action. */
export const SWIPE_FULL_FRACTION = 0.55;
/** …and never closer than this past the revealed buttons. */
export const SWIPE_FULL_MIN_EXTRA = 32;
/** Row width when the layout reports none (tests, a row not yet laid out). */
export const SWIPE_FALLBACK_WIDTH = 375;

/**
 * At most two actions in all, none flagged money. Returns what the row may
 * show (the first two, leading first) and the problems, for a dev warning.
 */
export function checkSwipeActions(
  leading: readonly SwipeAction[] = [],
  trailing: readonly SwipeAction[] = [],
): { leading: SwipeAction[]; trailing: SwipeAction[]; problems: string[] } {
  const problems: string[] = [];
  const clean = (list: readonly SwipeAction[]) =>
    list.filter((a) => {
      if (a && "money" in a) {
        problems.push(`"${a.label}" is a money action; money is a sheet from the row's ⋯, never a swipe`);
        return false;
      }
      return true;
    });
  let l = clean(leading);
  let t = clean(trailing);
  if (l.length + t.length > SWIPE_MAX_ACTIONS) {
    problems.push(`${l.length + t.length} swipe actions; a row has at most ${SWIPE_MAX_ACTIONS}`);
    l = l.slice(0, SWIPE_MAX_ACTIONS);
    t = t.slice(0, SWIPE_MAX_ACTIONS - l.length);
  }
  return { leading: l, trailing: t, problems };
}

/* ---- the pure decisions -------------------------------------------------- */

/**
 * Row offset (px, right positive) for a raw drag. Toward a side with actions
 * the row follows the finger 1:1 (so a long swipe can run the first action);
 * toward a side with none it rubber-bands.
 */
export function swipeRowOffset(raw: number, widths: { leading: number; trailing: number; row: number }): number {
  const row = widths.row || SWIPE_FALLBACK_WIDTH;
  if (raw > 0) return widths.leading > 0 ? Math.min(raw, row) : rubberBand(raw, row) * 0.5;
  if (raw < 0) return widths.trailing > 0 ? Math.max(raw, -row) : rubberBand(raw, row) * 0.5;
  return 0;
}

export type SwipeRelease = { kind: "close" } | { kind: "open"; side: SwipeSide } | { kind: "run"; side: SwipeSide };

/**
 * What a release does. `velocity` is signed px/ms (right positive). Past the
 * full-swipe line it runs the side's first action; otherwise kit-b's
 * `swipeSettle` decides between revealing the side and closing.
 */
export function swipeRowRelease(opts: {
  offset: number;
  velocity: number;
  widths: { leading: number; trailing: number; row: number };
  wasOpen: boolean;
}): SwipeRelease {
  const { offset, velocity, widths, wasOpen } = opts;
  if (offset === 0) return { kind: "close" };
  const side: SwipeSide = offset > 0 ? "leading" : "trailing";
  const width = widths[side];
  if (!(width > 0)) return { kind: "close" };
  const abs = Math.abs(offset);
  const row = widths.row || SWIPE_FALLBACK_WIDTH;
  if (abs >= Math.max(row * SWIPE_FULL_FRACTION, width + SWIPE_FULL_MIN_EXTRA)) return { kind: "run", side };
  // swipeSettle reads the trailing direction (negative toward the actions); mirror the leading side.
  const v = side === "trailing" ? velocity : -velocity;
  return swipeSettle({ offset: -abs, velocity: v, actionWidth: width, wasOpen }) ? { kind: "open", side } : { kind: "close" };
}

/** May this pointerdown start a swipe? Touch or pen, a compact width, not from an edge. */
export function swipeAllowed(e: Pick<PointerEvent, "pointerType" | "clientX" | "button">): boolean {
  if (typeof window === "undefined") return false;
  if (e.button > 0 || e.pointerType === "mouse") return false;
  if (!window.matchMedia?.(COMPACT_QUERY).matches) return false;
  return !cardInEdgeZone(e.clientX, window.innerWidth);
}

/* ---- the list context ---------------------------------------------------- */

/** What a row hands its list. The row owns its geometry and motion. */
export interface SwipeRowController {
  /** A swipe can start on this row now (it has actions, it is not busy). */
  enabled(): boolean;
  /** A finger came down: stop any spring and return the row's live offset. */
  begin(): number;
  /** Follow the finger: `raw` is base + travel. */
  move(raw: number): void;
  /** The finger lifted (or the gesture turned into a scroll: `cancelled`). */
  release(velocity: number, cancelled: boolean): void;
  close(): void;
  isOpen(): boolean;
}

export interface SwipeListContext {
  attach(root: HTMLElement): () => void;
  register(el: HTMLElement, row: SwipeRowController): void;
  unregister(el: HTMLElement): void;
  /** A row opened (or closed: null). Any other open row closes. */
  setOpen(row: SwipeRowController | null): void;
}

export const SWIPE_LIST_KEY: InjectionKey<SwipeListContext> = Symbol("swipe-list");

/** Elements a swipe never starts from: the revealed buttons, the ⋯, form fields. */
const NO_SWIPE = "[data-swipe-actions], [data-swipe-more], input, textarea, select, [data-no-swipe]";

export function createSwipeList(): SwipeListContext {
  const rows = new Map<HTMLElement, SwipeRowController>();
  let open: SwipeRowController | null = null;
  let openEl: HTMLElement | null = null;
  let root: HTMLElement | null = null;
  /** The click a swipe's pointerup may produce is not a tap. Cleared by the next pointerdown. */
  let suppressClick = false;
  let suppressTimer: ReturnType<typeof setTimeout> | undefined;

  interface Drag {
    id: number;
    row: SwipeRowController;
    el: HTMLElement;
    x: number;
    y: number;
    base: number;
    intent: "undecided" | "swipe" | "scroll";
    lx: number;
    lt: number;
    px: number;
    pt: number;
  }
  let drag: Drag | null = null;

  const rowOf = (target: EventTarget | null): [HTMLElement, SwipeRowController] | null => {
    const el = (target as Element | null)?.closest?.("[data-swipe-row]") as HTMLElement | null;
    const row = el && rows.get(el);
    return el && row ? [el, row] : null;
  };

  function setOpen(row: SwipeRowController | null) {
    if (row === open) return;
    const prev = open;
    open = null;
    // Another row opened: the old one closes (its close() calls back with null, a no-op now).
    if (prev && row) prev.close();
    open = row;
    openEl = null;
    if (row) for (const [el, r] of rows) if (r === row) openEl = el;
    if (open) document.addEventListener("pointerdown", onOutside, true);
    else document.removeEventListener("pointerdown", onOutside, true);
  }

  /** A touch outside the list closes the open row. Only listening while one is open. */
  function onOutside(e: PointerEvent) {
    if (root && root.contains(e.target as Node)) return;
    open?.close();
  }

  function onPointerDown(e: PointerEvent) {
    suppressClick = false;
    const hit = rowOf(e.target);
    // Touching another row, or the list between rows, closes the open one.
    if (open && (!hit || hit[1] !== open)) open.close();
    if (!hit || drag) return;
    const [el, row] = hit;
    if ((e.target as Element).closest(NO_SWIPE)) return;
    if (!swipeAllowed(e) || !row.enabled()) return;
    const base = row.begin();
    drag = { id: e.pointerId, row, el, x: e.clientX, y: e.clientY, base, intent: "undecided", lx: e.clientX, lt: e.timeStamp, px: e.clientX, pt: e.timeStamp };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  }

  function onPointerMove(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (drag.intent === "undecided") {
      const intent = swipeIntent(dx, e.clientY - drag.y);
      if (intent === "undecided") return;
      drag.intent = intent;
      // Axis lock: vertical wins, the list scrolls and the row lets go.
      if (intent === "scroll") return end(e, true);
      try {
        drag.el.setPointerCapture?.(e.pointerId);
      } catch {
        /* a pointer that already ended */
      }
    }
    drag.px = drag.lx;
    drag.pt = drag.lt;
    drag.lx = e.clientX;
    drag.lt = e.timeStamp;
    drag.row.move(drag.base + dx);
  }

  function onPointerUp(e: PointerEvent) {
    end(e, e.type === "pointercancel");
  }

  function end(e: PointerEvent, cancelled: boolean) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    if (d.intent === "undecided") {
      // A tap: the click goes through (and closes an open row). A row caught
      // mid-spring goes back to where it was heading.
      if (d.base !== 0) d.row.release(0, true);
      return;
    }
    if (d.intent === "swipe") {
      suppressClick = true;
      clearTimeout(suppressTimer);
      suppressTimer = setTimeout(() => (suppressClick = false), 400);
    }
    // A finger that rested before lifting has no velocity left.
    const velocity = e.timeStamp - d.lt > 80 ? 0 : (d.lx - d.px) / Math.max(1, d.lt - d.pt);
    d.row.release(velocity, cancelled || d.intent === "scroll");
  }

  /** The click after a swipe is not a tap; a tap on an open row's content closes it. */
  function onClickCapture(e: MouseEvent) {
    const t = e.target as Element | null;
    // The revealed buttons and the ⋯ always take their click.
    if (!t || t.closest("[data-swipe-actions], [data-swipe-more]")) return;
    if (suppressClick) {
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // A tap on an open row's content closes it rather than following the row.
    if (!open || !openEl || !openEl.contains(t)) return;
    e.preventDefault();
    e.stopPropagation();
    open.close();
  }

  return {
    attach(el) {
      root = el;
      el.addEventListener("pointerdown", onPointerDown);
      el.addEventListener("click", onClickCapture, true);
      return () => {
        el.removeEventListener("pointerdown", onPointerDown);
        el.removeEventListener("click", onClickCapture, true);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        document.removeEventListener("pointerdown", onOutside, true);
        drag = null;
        clearTimeout(suppressTimer);
        if (root === el) root = null;
      };
    },
    register(el, row) {
      rows.set(el, row);
    },
    unregister(el) {
      const row = rows.get(el);
      rows.delete(el);
      if (row && row === open) setOpen(null);
    },
    setOpen,
  };
}

/** For AppSwipeList: make the list's context and hand it to its rows. */
export function provideSwipeList(): SwipeListContext {
  const ctx = createSwipeList();
  provide(SWIPE_LIST_KEY, ctx);
  return ctx;
}

/**
 * For AppSwipeRow: the list's context, or (no list above) a context of its
 * own that the row attaches to its root. `own` says which.
 */
export function useSwipeRow(): { ctx: SwipeListContext; own: boolean } {
  const parent = inject(SWIPE_LIST_KEY, null);
  return parent ? { ctx: parent, own: false } : { ctx: createSwipeList(), own: true };
}
