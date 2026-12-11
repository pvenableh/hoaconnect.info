/**
 * Long press, for a list's phone selection (docs/plan-ux-rollout.md W5.1): a
 * touch or pen held still on an element for `ms` calls `onPress` with it, and
 * the click that follows the release is swallowed so the row does not also
 * open. A mouse never long-presses (the desk has checkboxes), and moving more
 * than `slop` px (a scroll) cancels.
 *
 * Bind the handlers on the list's container; `match` picks the element a press
 * is about (the row), so one listener serves every row.
 */
export interface LongPressOptions {
  ms?: number;
  slop?: number;
  /** The element a press is about, from the event target. null = ignore. */
  match: (target: Element) => Element | null;
  /** Off when false (not a phone, or nothing to select). */
  enabled?: () => boolean;
}

export const LONG_PRESS_MS = 500;

export function useLongPress(onPress: (el: Element) => void, opts: LongPressOptions) {
  const ms = opts.ms ?? LONG_PRESS_MS;
  const slop = opts.slop ?? 10;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: { x: number; y: number; id: number } | null = null;
  let fired = false;

  function cancel() {
    if (timer) clearTimeout(timer);
    timer = null;
    start = null;
  }

  function onPointerdown(e: PointerEvent) {
    fired = false;
    if (e.pointerType === "mouse" || e.button > 0) return;
    if (opts.enabled && !opts.enabled()) return;
    const el = e.target instanceof Element ? opts.match(e.target) : null;
    if (!el) return;
    cancel();
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    timer = setTimeout(() => {
      timer = null;
      start = null;
      fired = true;
      onPress(el);
    }, ms);
  }

  function onPointermove(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > slop) cancel();
  }

  /** Swallow the click a long press ends in. Bind in the capture phase. */
  function onClickCapture(e: Event) {
    if (!fired) return;
    fired = false;
    e.preventDefault();
    e.stopPropagation();
  }

  /** The press menu a held touch opens on some phones. */
  function onContextmenu(e: Event) {
    if (start || fired) e.preventDefault();
  }

  if (getCurrentScope()) onScopeDispose(cancel);

  return {
    onPointerdown,
    onPointermove,
    onPointerup: cancel,
    onPointercancel: cancel,
    onClickCapture,
    onContextmenu,
  };
}
