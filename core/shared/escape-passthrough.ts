/**
 * Whether an Escape keydown was used by something under the listener.
 *
 * ProseMirror prevents every Escape typed in an editor: prosemirror-view's
 * `captureKeyDown` returns true for keyCode 27 whether or not anything used
 * the key. A listener that reads `defaultPrevented` as "a layer above handled
 * this" (the slide-over stack) therefore never closed from inside a composer.
 *
 * An editor that leaves an Escape unused calls `passEscape(event)`, and such
 * listeners ask `escapeClaimed(event)` instead of `event.defaultPrevented`.
 */
const passed = new WeakSet<Event>();

export function passEscape(event: Event): void {
  passed.add(event);
}

export function escapeClaimed(event: Event): boolean {
  return event.defaultPrevented && !passed.has(event);
}

/**
 * Leave an editor on Escape without dropping focus to <body>.
 *
 * Focus moves to the nearest surface marked `data-escape-home` (a slide-over
 * panel, a sheet) so the next Escape is aimed inside that layer and the
 * keyboard user stays where they were; with no such surface the editor just
 * blurs.
 */
export function leaveEditor(dom: HTMLElement): void {
  const home = dom.closest<HTMLElement>("[data-escape-home]");
  if (home) home.focus({ preventScroll: true });
  else dom.blur();
}
