// Deferred commits (docs/plan-home-hybrid.md (b), "Instant verbs commit late"):
// an action is shown as done at once, but its write waits out the Undo window.
// Undo inside the window costs no server call; leaving the page flushes what is
// waiting so nothing is lost. Generic: any list that offers Undo can use it.
//
// Pure apart from the timer, which is injectable so tests need no fake clock.

export const UNDO_WINDOW_MS = 6000;

export interface DeferredHandle {
  /** Cancel the write if it has not gone yet. True when it was cancelled. */
  undo: () => boolean;
  /**
   * Call `fn` once this entry is settled: just before its write is sent (the
   * window ran out, or a flush), when it is undone, or when a newer defer on the
   * same key replaces it. Already settled: `fn` runs at once. The Undo toast
   * hangs off this, so it is gone by the time the write goes (`showUndoToast`).
   */
  onSettled?: (fn: () => void) => void;
}

export interface DeferredQueue {
  /** Hold `commit` for the window, then run it. */
  defer: (key: string, commit: () => Promise<unknown> | unknown) => DeferredHandle;
  /** Run every held commit now (page hide, unmount). */
  flush: () => Promise<void>;
  /** Keys still waiting. */
  pending: () => string[];
}

interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (id: unknown) => void;
}

const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) };

export function createDeferredQueue(opts: { delay?: number; timers?: Timers; onError?: (key: string, e: unknown) => void } = {}): DeferredQueue {
  const delay = opts.delay ?? UNDO_WINDOW_MS;
  const timers = opts.timers ?? realTimers;
  type Entry = { id: unknown; commit: () => Promise<unknown> | unknown; settled: boolean; listeners: (() => void)[] };
  const held = new Map<string, Entry>();

  const settle = (e: Entry) => {
    if (e.settled) return;
    e.settled = true;
    const fns = e.listeners.splice(0);
    for (const fn of fns) {
      try {
        fn();
      } catch {
        /* a listener must not stop the write */
      }
    }
  };

  const run = async (key: string) => {
    const h = held.get(key);
    if (!h) return;
    held.delete(key);
    // The toast goes before the write does: an Undo seen is an Undo that works.
    settle(h);
    try {
      await h.commit();
    } catch (e) {
      opts.onError?.(key, e);
    }
  };

  return {
    defer(key, commit) {
      const was = held.get(key);
      if (was) {
        timers.clear(was.id);
        settle(was);
      }
      const id = timers.set(() => void run(key), delay);
      const entry: Entry = { id, commit, settled: false, listeners: [] };
      held.set(key, entry);
      return {
        undo: () => {
          const h = held.get(key);
          if (!h || h.id !== id) return false;
          timers.clear(h.id);
          held.delete(key);
          settle(h);
          return true;
        },
        onSettled: (fn) => {
          if (entry.settled) fn();
          else entry.listeners.push(fn);
        },
      };
    },
    async flush() {
      const keys = [...held.keys()];
      for (const k of keys) timers.clear(held.get(k)!.id);
      await Promise.all(keys.map(run));
    },
    pending: () => [...held.keys()],
  };
}
