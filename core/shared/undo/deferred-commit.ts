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
  const held = new Map<string, { id: unknown; commit: () => Promise<unknown> | unknown }>();

  const run = async (key: string) => {
    const h = held.get(key);
    if (!h) return;
    held.delete(key);
    try {
      await h.commit();
    } catch (e) {
      opts.onError?.(key, e);
    }
  };

  return {
    defer(key, commit) {
      const was = held.get(key);
      if (was) timers.clear(was.id);
      const id = timers.set(() => void run(key), delay);
      held.set(key, { id, commit });
      return {
        undo: () => {
          const h = held.get(key);
          if (!h || h.id !== id) return false;
          timers.clear(h.id);
          held.delete(key);
          return true;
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
