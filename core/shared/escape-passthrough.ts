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
