/**
 * useTaskQuickDone — Done and Not done on my tasks (docs/plan-ux-rollout.md
 * 2.3 and W3.2): the row's swipe, its check, its ⋯ and the review stack's card.
 *
 * An instant verb in the home's sense, shaped as useChannelQuickActions: the
 * task shows done at once, the write waits out the 6 s Undo window
 * (`createDeferredQueue`), so Undo makes no call, and what is waiting is
 * written when the page hides or the list unmounts. `onCommitted` runs after a
 * write lands (the page refreshes its list).
 */
import { toast } from "vue-sonner";
import { createDeferredQueue } from "#core/shared/undo/deferred-commit";
import { showUndoToast } from "#core/app/utils/undo-toast";
import { taskDone, type HomeTask } from "#core/shared/home/board-team-home";
import { failureReason } from "#core/shared/failure-reason";

export function useTaskQuickDone(opts: { orgId: MaybeRefOrGetter<string | null | undefined>; onCommitted?: () => unknown }) {
  /** Inside the Undo window: the done state the row shows meanwhile. */
  const held = ref(new Map<string, boolean>());
  /** The last change, for the stack's ⌘Z. */
  let last: { id: string; undo: () => void } | null = null;

  let leaving = false;
  const queue = createDeferredQueue({ onError: (k) => console.warn("[tasks] deferred write failed", k) });

  const release = (id: string) => {
    const next = new Map(held.value);
    next.delete(id);
    held.value = next;
  };

  const isDone = (t: HomeTask): boolean => (held.value.has(t.id) ? !!held.value.get(t.id) : taskDone(t));

  /** The tasks as the person sees them: held changes applied. */
  function view<T extends HomeTask>(tasks: readonly T[]): T[] {
    if (!held.value.size) return [...tasks];
    const now = new Date().toISOString();
    return tasks.map((t) =>
      held.value.has(t.id)
        ? { ...t, status: held.value.get(t.id) ? "completed" : "in_progress", date_completed: held.value.get(t.id) ? now : null }
        : t,
    );
  }

  /** Each task's write still waiting, so flipping it back inside the window cancels it. */
  const handles = new Map<string, { undo: () => boolean }>();

  function setDone(t: HomeTask, done: boolean) {
    if (isDone(t) === done) return;
    // Back to what the server has, inside the window: cancel the waiting write, write nothing.
    if (held.value.has(t.id) && taskDone(t) === done) {
      handles.get(t.id)?.undo();
      handles.delete(t.id);
      release(t.id);
      if (last?.id === t.id) last = null;
      return;
    }
    held.value = new Map(held.value).set(t.id, done);
    const handle = queue.defer(`done:${t.id}`, async () => {
      // Past the window: nothing left to undo.
      if (last?.id === t.id) last = null;
      handles.delete(t.id);
      try {
        // The PATCH useTasks().update makes, with keepalive when the page is going away.
        await $fetch(`/api/org/tasks/${t.id}`, {
          method: "PATCH",
          body: { orgId: toValue(opts.orgId), status: done ? "completed" : "in_progress" },
          ...(leaving ? { keepalive: true } : {}),
        });
        await opts.onCommitted?.();
      } catch (e: any) {
        toast.error(failureReason(e, "Couldn't change the task"));
      } finally {
        release(t.id);
      }
    });
    // Too late once written: the row already shows what the server has. Undone
    // from the stack (⌘Z), the entry settles and the toast goes with it.
    const undo = (): boolean => {
      const ok = handle.undo();
      if (ok) release(t.id);
      if (last?.id === t.id) last = null;
      return ok;
    };
    handles.set(t.id, handle);
    last = { id: t.id, undo: () => void undo() };
    const title = t.title || "Task";
    showUndoToast(done ? `Done: ${title}` : `Not done: ${title}`, { handle, undo, tooLate: done ? "The task was already marked done." : "The task was already reopened." });
  }

  const toggle = (t: HomeTask) => setDone(t, !isDone(t));

  /** Undo the last change still in its window. False when there is none. */
  function undoLast(): boolean {
    if (!last) return false;
    last.undo();
    return true;
  }

  const flush = () => {
    leaving = true;
    return queue.flush().finally(() => (leaving = false));
  };

  if (import.meta.client && getCurrentInstance()) {
    const onHide = () => void flush();
    const onVis = () => document.visibilityState === "hidden" && void flush();
    onMounted(() => {
      window.addEventListener("pagehide", onHide);
      document.addEventListener("visibilitychange", onVis);
    });
    onBeforeUnmount(() => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVis);
      void flush();
    });
  }

  return { isDone, view, setDone, toggle, undoLast, flush, pending: queue.pending };
}
