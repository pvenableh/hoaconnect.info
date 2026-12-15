/**
 * useAcknowledge — record that a person has seen a notice
 * (`POST /api/org/acknowledgments`, which sets the unique key). Extracted from
 * HomeAcknowledge so the home's card stack can call the same verb.
 *
 * `acknowledgeLater` is the stack's instant verb: shown done at once, written
 * after the Undo window (an acknowledgment is a record the board relies on and
 * has no server-side un-acknowledge), and flushed on `pagehide` or when the tab
 * is hidden, so leaving does not lose it.
 */
import { createDeferredQueue, type DeferredHandle } from "#core/shared/undo/deferred-commit";

export type AckMethod = "swipe" | "button";

export function useAcknowledge(orgId: MaybeRefOrGetter<string | null | undefined>) {
  const post = (announcementId: string, method: AckMethod, keepalive = false) =>
    $fetch("/api/org/acknowledgments", {
      method: "POST",
      body: { orgId: toValue(orgId), announcementId, method },
      // A flush on page hide must outlive the page.
      ...(keepalive ? { keepalive: true } : {}),
    });

  /** Write now; throws when the server refuses. */
  const acknowledge = (announcementId: string, method: AckMethod) => post(announcementId, method);

  let leaving = false;
  const queue = createDeferredQueue({ onError: (k) => console.warn("[acknowledge] deferred write failed", k) });

  /**
   * Write after the Undo window; `undo()` inside it costs no call. The row was
   * shown done already, so `onFailed` is where the screen takes that back.
   */
  const acknowledgeLater = (announcementId: string, method: AckMethod, onFailed?: (error: unknown) => void): DeferredHandle =>
    queue.defer(`ack:${announcementId}`, () =>
      post(announcementId, method, leaving).catch((error: unknown) => {
        onFailed?.(error);
        throw error;
      })
    );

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

  return { acknowledge, acknowledgeLater, flush, pending: queue.pending };
}
