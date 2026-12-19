/**
 * The decisions behind the phone's swipe-from-the-left-edge back gesture
 * (core/app/composables/useEdgeSwipeBack.ts), kept pure so they stay under test.
 */

/** useState key: set just before the swipe navigates, read once by
 *  page-transition.global, which then cuts (the swipe plays the motion). */
export const EDGE_SWIPE_STATE = "edge-swipe-navigating";

/** How close to the left edge a drag must start, in px. */
export const EDGE_PX = 24;
/** Movement before the gesture decides whether it is sideways (and ours) or a scroll. */
export const DECIDE_PX = 10;
/** Released past this share of the screen's width, it goes back… */
export const COMMIT_SHARE = 1 / 3;
/** …or flicked faster than this, in px/ms, once it has moved a little. */
export const COMMIT_VELOCITY = 0.45;
const FLICK_MIN_PX = 24;

export interface EdgeSwipePlatform {
  /** iPhone or iPad: the system owns the left edge there, in Safari and installed alike. */
  ios: boolean;
  /** An installed web app (any platform with its own back gesture there). */
  standalone: boolean;
  reducedMotion: boolean;
  /** Phone width (the shared `compact` width class). */
  compact: boolean;
  /** A finger is the primary pointer. */
  coarse: boolean;
}

/**
 * Whether the web gesture runs at all. Not where the platform already has one
 * that a page cannot turn off (iOS Safari and every installed iOS web app: both
 * would run and pop twice for one swipe), not under reduced motion (the gesture
 * is the animation; Back is still there), and only on a phone held by a finger.
 */
export function edgeSwipeAllowed(p: EdgeSwipePlatform): boolean {
  return !p.ios && !p.standalone && !p.reducedMotion && p.compact && p.coarse;
}

export type SwipeTarget = { kind: "history" } | { kind: "push"; to: string } | null;

const pathOf = (url: string) => url.split(/[?#]/)[0]!.replace(/\/+$/, "") || "/";

/**
 * Where the swipe goes. The page's own way back first (the top bar's back
 * capsule: one level up), and through history when that is also the entry
 * behind this one, so history stays clean and the pop plays as a pop. With no
 * back target it is the browser's Back, as it was; with neither, nowhere.
 */
export function swipeTarget(backTo: string | null | undefined, historyBack: string | null | undefined): SwipeTarget {
  if (backTo) {
    return historyBack && pathOf(historyBack) === pathOf(backTo) ? { kind: "history" } : { kind: "push", to: backTo };
  }
  return historyBack ? { kind: "history" } : null;
}

/** Released here, does it go back? */
export function shouldCommit(dx: number, width: number, velocity: number): boolean {
  if (dx <= 0) return false;
  return dx > width * COMMIT_SHARE || (velocity > COMMIT_VELOCITY && dx > FLICK_MIN_PX);
}

/** Past the decision distance, is this drag sideways (ours), up/down (a scroll), or not yet known? */
export function dragAxis(dx: number, dy: number): "x" | "y" | null {
  if (Math.abs(dx) < DECIDE_PX && Math.abs(dy) < DECIDE_PX) return null;
  return dx > 0 && Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}
