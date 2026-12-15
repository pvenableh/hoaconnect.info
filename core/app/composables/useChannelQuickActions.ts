/**
 * useChannelQuickActions — the channel roster's two swipe verbs on phones
 * (docs/plan-ux-rollout.md 2.3 and W2.1): Mark read and Mute / Unmute.
 *
 * Both are instant verbs in the home's sense: shown done at once, written after
 * the 6 s Undo window (`createDeferredQueue`), so Undo costs no call, and
 * flushed when the page hides or the roster unmounts so leaving loses nothing.
 * Mark read has to wait: the server's read cursor only moves forward, so a read
 * that went out could not be taken back.
 *
 * What the row shows comes from the shared unread state (`useChannelUnread`,
 * which now carries each channel's `muted` flag), overlaid with what is still
 * held here. No new reads: the mute flag rides the unread call the roster
 * already makes.
 */
import { toast } from "vue-sonner";
import { createDeferredQueue } from "#core/shared/undo/deferred-commit";
import { showUndoToast } from "#core/app/utils/undo-toast";
import { failureReason } from "#core/shared/failure-reason";

export interface QuickChannel {
  id: string;
  /** How the toast names it ("#general", or a person for a DM). */
  name: string;
}

export function useChannelQuickActions() {
  const unread = useChannelUnread();

  /** Read inside the Undo window: the row shows no badge until it commits or is undone. */
  const readHeld = ref(new Set<string>());
  /** Mute inside the Undo window: the state the row shows meanwhile. */
  const muteHeld = ref(new Map<string, boolean>());

  let leaving = false;
  const queue = createDeferredQueue({ onError: (k) => console.warn("[channels] deferred write failed", k) });

  const release = (id: string) => {
    const next = new Set(readHeld.value);
    next.delete(id);
    readHeld.value = next;
  };
  const releaseMute = (id: string) => {
    const next = new Map(muteHeld.value);
    next.delete(id);
    muteHeld.value = next;
  };

  const countFor = (id: string): number => (readHeld.value.has(id) ? 0 : unread.countFor(id));
  const isMuted = (id: string): boolean =>
    muteHeld.value.has(id) ? !!muteHeld.value.get(id) : unread.mutedFor(id);

  function markRead(ch: QuickChannel) {
    if (!countFor(ch.id)) return;
    const at = new Date().toISOString();
    readHeld.value = new Set([...readHeld.value, ch.id]);
    const handle = queue.defer(`read:${ch.id}`, async () => {
      try {
        await unread.markRead(ch.id, at, { keepalive: leaving });
      } finally {
        release(ch.id);
      }
    });
    showUndoToast(`Marked read: ${ch.name}`, { handle, onUndone: () => release(ch.id), tooLate: "It was already marked read." });
  }

  function setMuted(ch: QuickChannel, muted: boolean) {
    const was = isMuted(ch.id);
    if (was === muted) return;
    muteHeld.value = new Map(muteHeld.value).set(ch.id, muted);
    const handle = queue.defer(`mute:${ch.id}`, async () => {
      try {
        await $fetch(`/api/hoa/channels/${ch.id}/mute`, {
          method: "POST",
          body: { muted },
          ...(leaving ? { keepalive: true } : {}),
        });
        unread.setMuted(ch.id, muted);
      } catch (e: any) {
        toast.error(failureReason(e, "Couldn't change notifications"));
      } finally {
        releaseMute(ch.id);
      }
    });
    showUndoToast(muted ? `Muted: ${ch.name}` : `Unmuted: ${ch.name}`, {
      handle,
      onUndone: () => releaseMute(ch.id),
      tooLate: muted ? "It was already muted." : "It was already unmuted.",
    });
  }

  const toggleMute = (ch: QuickChannel) => setMuted(ch, !isMuted(ch.id));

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

  return { countFor, isMuted, markRead, setMuted, toggleMute, flush, pending: queue.pending };
}
