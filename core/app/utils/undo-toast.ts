/**
 * showUndoToast — the one Undo toast for every late-commit verb (home stack,
 * tasks, profile approvals, moderation Hide, request Close, channel read and
 * mute, notice acknowledgments).
 *
 * The toast and the write share one deadline: the toast is dismissed when the
 * deferred entry settles (`DeferredHandle.onSettled`), which is just before the
 * write is sent, whether the window ran out or the page flushed on hide. Sonner
 * pauses its own timer while the toast is hovered or the page is hidden, so its
 * duration alone could leave an Undo on screen after the write went (wave 7
 * closed two demo requests that way). An Undo that still arrives late (a tap in
 * the same instant) says plainly that it was too late instead of doing nothing.
 */
import { toast } from "vue-sonner";
import { UNDO_WINDOW_MS, type DeferredHandle } from "#core/shared/undo/deferred-commit";

export interface UndoToastOptions {
  /** The deferred write this toast can take back. Null: nothing to wait on (Undo always works). */
  handle: DeferredHandle | null;
  description?: string;
  /**
   * Take it back. Defaults to `handle.undo()`. Return false when it could not be
   * (already written): the person is told so.
   */
  undo?: () => boolean;
  /** Runs after a successful undo (put the row back). */
  onUndone?: () => void;
  /** What the late Undo says, e.g. "Already closed." */
  tooLate?: string;
  /** Toast duration; defaults to the queue's window. The settle hook is what guarantees the deadline. */
  duration?: number;
}

export const TOO_LATE_TITLE = "Too late to undo";

export function showUndoToast(title: string, o: UndoToastOptions): string | number {
  const undo = o.undo ?? (() => o.handle?.undo() ?? false);
  const id = toast(title, {
    description: o.description,
    duration: o.duration ?? UNDO_WINDOW_MS,
    action: {
      label: "Undo",
      onClick: () => {
        if (undo()) o.onUndone?.();
        else toast(TOO_LATE_TITLE, { description: o.tooLate ?? "It was already saved." });
      },
    },
  });
  o.handle?.onSettled?.(() => toast.dismiss?.(id));
  return id;
}
