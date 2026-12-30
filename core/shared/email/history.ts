/**
 * A bounded undo / redo stack of snapshots. Pure and self-contained: no Vue and
 * nothing from the app, so HOA Connect can copy this file (and its tests) as-is.
 *
 * The caller owns what a snapshot is and must hand over a copy it will not mutate
 * afterwards. The history only orders them.
 *
 * Usage: `reset(initial)` when the document loads; `push(next)` after every edit;
 * `undo()` / `redo()` return the snapshot to show, or null when there is none.
 */

export interface HistoryOptions<T> {
  /** Most snapshots kept, the current one included. Default 100. */
  limit?: number;
  /** Two snapshots that are equal are one: a push of the current state is ignored. */
  equals?: (a: T, b: T) => boolean;
  /** Clock for coalescing, in ms. Injectable for tests. */
  now?: () => number;
}

export interface PushOptions {
  /**
   * Pushes with the same key inside `windowMs` of the previous one replace the
   * current snapshot instead of adding a step, so a burst of keystrokes in one
   * field undoes as one.
   */
  coalesceKey?: string;
  windowMs?: number;
}

export interface History<T> {
  reset(initial: T): void;
  push(next: T, opts?: PushOptions): boolean;
  undo(): T | null;
  redo(): T | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly current: T | undefined;
  /** How many steps back / forward are available. */
  readonly undoDepth: number;
  readonly redoDepth: number;
}

export const DEFAULT_HISTORY_LIMIT = 100;
export const DEFAULT_COALESCE_MS = 800;

export function createHistory<T>(options: HistoryOptions<T> = {}): History<T> {
  const limit = Math.max(2, Math.floor(options.limit ?? DEFAULT_HISTORY_LIMIT));
  const equals = options.equals ?? ((a: T, b: T) => a === b);
  const now = options.now ?? (() => Date.now());

  // Oldest first. `index` points at the current snapshot.
  let stack: T[] = [];
  let index = -1;
  let lastKey: string | null = null;
  let lastAt = 0;

  return {
    reset(initial) {
      stack = [initial];
      index = 0;
      lastKey = null;
      lastAt = 0;
    },

    push(next, opts = {}) {
      if (index < 0) {
        this.reset(next);
        return true;
      }

      if (equals(stack[index] as T, next)) return false;
      const at = now();
      const windowMs = opts.windowMs ?? DEFAULT_COALESCE_MS;
      const merge = opts.coalesceKey != null && opts.coalesceKey === lastKey && at - lastAt <= windowMs && index > 0;
      // A new edit ends the redo branch.
      stack = stack.slice(0, index + 1);

      if (merge) {
        stack[index] = next;
      } else {
        stack.push(next);
        if (stack.length > limit) stack = stack.slice(stack.length - limit);
        index = stack.length - 1;
      }

      lastKey = opts.coalesceKey ?? null;
      lastAt = at;
      return true;
    },

    undo() {
      if (index <= 0) return null;
      index -= 1;
      lastKey = null; // an edit after an undo never merges into the step it left
      return stack[index] as T;
    },

    redo() {
      if (index < 0 || index >= stack.length - 1) return null;
      index += 1;
      lastKey = null;
      return stack[index] as T;
    },

    get canUndo() {
      return index > 0;
    },
    get canRedo() {
      return index >= 0 && index < stack.length - 1;
    },
    get current() {
      return index >= 0 ? stack[index] : undefined;
    },
    get undoDepth() {
      return Math.max(0, index);
    },
    get redoDepth() {
      return index < 0 ? 0 : stack.length - 1 - index;
    },
  };
}
