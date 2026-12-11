/**
 * Motion kit B — the pure decisions behind useSharedElement, AppBottomSheet's drag,
 * useSwipeRow and AppLargeTitle.
 *
 * Same rule as kit A: every function takes `reduced` (or has no motion at all),
 * so "a no-op under reduced motion" is a plain unit test. Under `reduced` a plan
 * says "do not animate" and still carries the end state.
 */
import { DURATION } from "./index";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/* ---- useSharedElement --------------------------------------------------- */

export interface SharedElementPlan {
  animate: boolean;
  /** Seconds. */
  duration: number;
  /** Transform that puts the destination where the source is (apply, then release to none). */
  from: { dx: number; dy: number; sx: number; sy: number };
}

/** A row grows into its panel: the destination starts as the source's box. */
export function sharedElementPlan(source: Rect | null, dest: Rect | null, reduced: boolean): SharedElementPlan {
  const none = { animate: false, duration: 0, from: { dx: 0, dy: 0, sx: 1, sy: 1 } };
  if (reduced || !source || !dest) return none;
  if (source.width <= 0 || source.height <= 0 || dest.width <= 0 || dest.height <= 0) return none;
  return {
    animate: true,
    duration: DURATION.page / 1000,
    from: {
      dx: source.x - dest.x,
      dy: source.y - dest.y,
      sx: source.width / dest.width,
      sy: source.height / dest.height,
    },
  };
}

/* ---- AppBottomSheet drag ------------------------------------------------ */

/** Past either of these on release, the sheet moves on rather than springs back. */
export const SHEET_DISMISS_DISTANCE = 100;
export const SHEET_DISMISS_VELOCITY = 0.5; // px per ms
export const SHEET_RUBBER_BAND = 0.3;
/** From large, a pull past this (or a fling past the velocity) skips medium. */
export const SHEET_FLING_DISTANCE = 260;
export const SHEET_FLING_VELOCITY = 1.5;
/** From medium, an upward pull past this returns to large. */
export const SHEET_RAISE_DISTANCE = 60;
/** Detent heights, as fractions of the viewport. */
export const SHEET_MEDIUM_VH = 0.5;
export const SHEET_LARGE_VH = 0.88;
/** Medium is offered only when the content is taller than it by this much. */
export const SHEET_MEDIUM_SLACK = 48;

/**
 * Downward tracks the finger 1:1; upward rubber-bands on iOS's curve against
 * `dimension` (roughly the viewport height).
 */
export function sheetDragOffset(delta: number, dimension = 800): number {
  return delta >= 0 ? delta : rubberBand(delta, dimension);
}

export type SheetDetent = "medium" | "large";

/**
 * Where a header drag lands (E§6d). `offset` is px moved (down positive),
 * `velocity` px/ms at release, `canMedium` whether medium differs from large
 * for this content. Down from large settles at medium when it can, unless the
 * pull is long or fast; down from medium dismisses; up from medium returns to
 * large. Anything short of a threshold stays put.
 */
export function sheetDetentRelease(opts: {
  from: SheetDetent;
  offset: number;
  velocity: number;
  canMedium: boolean;
}): SheetDetent | "dismiss" {
  const { from, offset: d, velocity: v, canMedium } = opts;
  const down = d > SHEET_DISMISS_DISTANCE || v > SHEET_DISMISS_VELOCITY;
  if (from === "medium") {
    if (d < -SHEET_RAISE_DISTANCE || v < -SHEET_DISMISS_VELOCITY) return "large";
    return down ? "dismiss" : "medium";
  }
  if (!down) return "large";
  if (canMedium && d < SHEET_FLING_DISTANCE && v < SHEET_FLING_VELOCITY) return "medium";
  return "dismiss";
}

/* ---- useSwipeRow -------------------------------------------------------- */

/** Travel before the gesture decides between swiping and scrolling. */
export const SWIPE_LOCK_PX = 8;
export const SWIPE_OPEN_FRACTION = 0.4;
export const SWIPE_OPEN_VELOCITY = 0.4;

/**
 * Which way a pointer move is going: `swipe` once horizontal travel wins,
 * `scroll` once vertical does (the row then lets go), `undecided` until then.
 */
export function swipeIntent(dx: number, dy: number): "swipe" | "scroll" | "undecided" {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < SWIPE_LOCK_PX) return "undecided";
  return ax > ay ? "swipe" : "scroll";
}

/**
 * Row offset for a drag: the row follows the finger toward the actions
 * (negative x), up to the actions' width, then rubber-bands past it. Dragging
 * the other way from closed barely moves.
 */
export function swipeOffset(delta: number, base: number, actionWidth: number): number {
  const raw = base + delta;
  if (raw > 0) return raw * SHEET_RUBBER_BAND * 0.5;
  if (raw < -actionWidth) return -actionWidth + (raw + actionWidth) * SHEET_RUBBER_BAND;
  return raw;
}

export function swipeSettle(opts: { offset: number; velocity: number; actionWidth: number; wasOpen: boolean }): boolean {
  // velocity is signed px/ms; negative is toward the actions.
  if (opts.velocity < -SWIPE_OPEN_VELOCITY) return true;
  if (opts.velocity > SWIPE_OPEN_VELOCITY) return false;
  return Math.abs(opts.offset) > opts.actionWidth * SWIPE_OPEN_FRACTION && (opts.wasOpen || opts.offset < 0);
}

/* ---- AppLargeTitle ------------------------------------------------------ */

/**
 * 0 while the large title is fully in view, 1 once it has collapsed into the
 * bar. Reduced motion snaps at the halfway point instead of scrubbing.
 */
export function largeTitleProgress(scrollY: number, range: number, reduced: boolean): number {
  if (!(range > 0)) return scrollY > 0 ? 1 : 0;
  const p = Math.min(1, Math.max(0, scrollY / range));
  return reduced ? (p >= 0.5 ? 1 : 0) : p;
}

/* ---- Card stack (Home/CardStack) ---------------------------------------- */

/** Commit distance: this fraction of the card width, capped at the px value. */
export const CARD_COMMIT_FRACTION = 0.35;
export const CARD_COMMIT_MAX_PX = 120;
/** A flick at this speed (px per ms) commits, given at least the min travel. */
export const CARD_COMMIT_VELOCITY = 0.5;
export const CARD_COMMIT_MIN_TRAVEL = 32;
/** A pointerdown this close to either viewport edge belongs to the system / edge-swipe-back. */
export const CARD_EDGE_DEADZONE = 28;
/** Tilt: dx / divisor degrees, clamped to ± max. */
export const CARD_TILT_DIVISOR = 22;
export const CARD_TILT_MAX = 8;
/** Each slot down the stack is this much smaller, this much lower and this much fainter. */
export const CARD_PEEK_SCALE_STEP = 0.05;
export const CARD_PEEK_OFFSET_PX = 12;
export const CARD_PEEK_OPACITY_STEP = 0.4;

export type CardSwipeOutcome = "do" | "later" | "return";

export function cardCommitDistance(width: number): number {
  return Math.min(Math.max(0, width) * CARD_COMMIT_FRACTION, CARD_COMMIT_MAX_PX);
}

/**
 * Where a released card goes. `dx` is px moved (right positive = do, left =
 * later), `velocity` signed px/ms. Commits past the distance, or on a flick in
 * the same direction with enough travel. A direction flagged false (nothing
 * to do, a stack of one) always springs back.
 */
export function cardSwipeRelease(opts: {
  dx: number;
  velocity: number;
  width: number;
  canCommitRight?: boolean;
  canCommitLeft?: boolean;
}): CardSwipeOutcome {
  const { dx, velocity: v, width, canCommitRight = true, canCommitLeft = true } = opts;
  const dist = cardCommitDistance(width);
  const commits = (d: number, speed: number) =>
    d >= dist || (speed >= CARD_COMMIT_VELOCITY && d >= CARD_COMMIT_MIN_TRAVEL);
  if (dx > 0 && canCommitRight && commits(dx, v)) return "do";
  if (dx < 0 && canCommitLeft && commits(-dx, -v)) return "later";
  return "return";
}

/** True when a pointerdown at `clientX` is inside either edge's dead zone. */
export function cardInEdgeZone(clientX: number, viewportWidth: number): boolean {
  return clientX < CARD_EDGE_DEADZONE || clientX > viewportWidth - CARD_EDGE_DEADZONE;
}

/** Degrees of tilt for a drag; none under reduced motion. */
export function cardTilt(dx: number, reduced: boolean): number {
  if (reduced || dx === 0) return 0;
  return Math.max(-CARD_TILT_MAX, Math.min(CARD_TILT_MAX, dx / CARD_TILT_DIVISOR));
}

export interface PeekPose {
  scale: number;
  /** px, downward. */
  y: number;
  opacity: number;
}

/**
 * Pose of the card `depth` slots under the top (1 or 2). At rest: depth 1 is
 * scale 0.95, y 12, opacity 1; depth 2 is scale 0.90, y 24, opacity 0.6.
 * `progress` (|dx| / commit distance, clamped 0..1) moves each card one slot
 * up, so at 1 depth 1 wears the top pose (1, 0, 1) and depth 2 wears depth 1's.
 * Opacity is 1 at slots 0..1 and fades 0.4 per slot beyond. Reduced motion
 * ignores progress: the peeks hold still.
 */
export function peekPose(depth: number, progress: number, reduced: boolean): PeekPose {
  const p = reduced ? 0 : Math.min(1, Math.max(0, progress || 0));
  const slot = Math.max(0, depth - p);
  return {
    scale: 1 - CARD_PEEK_SCALE_STEP * slot,
    y: CARD_PEEK_OFFSET_PX * slot,
    opacity: Math.max(0, Math.min(1, 1 - CARD_PEEK_OPACITY_STEP * (slot - 1))),
  };
}

/**
 * iOS's rubber band: past a limit, travel shrinks the further you pull and
 * never reaches `dimension`. About `offset * constant` for small pulls; odd.
 */
export function rubberBand(offset: number, dimension: number, constant = 0.55): number {
  if (!(dimension > 0) || offset === 0) return 0;
  const a = Math.abs(offset);
  return Math.sign(offset) * (1 - 1 / ((a * constant) / dimension + 1)) * dimension;
}
