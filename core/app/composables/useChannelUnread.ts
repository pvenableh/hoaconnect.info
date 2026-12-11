/**
 * Channel unread state — one number, shared by the roster badges, the thread's
 * "New" divider, the dock, and the OS app badge.
 *
 * Adapted from Earnest's `useChannelUnread`, with the same two structural
 * choices and one addition.
 *
 * The `useState` singleton is why every surface agrees. `last_read_at` has
 * existed on `hoa_channel_members` since channels shipped and was never written
 * to; the counts it now feeds are computed server-side (`/api/hoa/channels/
 * unread`) precisely so that "unread" is one definition living in one place
 * rather than a per-component guess.
 *
 * The in-flight guard is why opening the app costs one request instead of six.
 * The roster, the thread, the panel, the dock and the badge tracker all call
 * `refresh()` on mount; without collapsing them, Earnest measured four
 * concurrent fetches of the same endpoint on a single page load.
 *
 * The addition is realtime. Earnest polls this every 45s; here it rides the
 * Phase 2a WebSocket manager, so a message arriving in another channel updates
 * the badge within a debounce window rather than within a poll window, and it
 * does so on the socket the bell and the open thread are already using — no
 * second connection, no second token fetch. The subscription is module-level so
 * mounting five consumers still watches once.
 */

export interface ChannelUnread {
  count: number;
  lastReadAt: string | null;
  /** True when the caller muted the channel (the server sends it only then). */
  muted?: boolean;
}

interface UnreadState {
  channels: Record<string, ChannelUnread>;
  total: number;
}

/** Collapse the ~6 mount-time callers into one request. */
let _inflight: Promise<void> | null = null;
/** The single realtime watcher, and how many composables still want it. */
let _release: (() => void) | null = null;
let _watchers = 0;
let _debounce: ReturnType<typeof setTimeout> | null = null;

const REFRESH_DEBOUNCE_MS = 600;

export function useChannelUnread() {
  const state = useState<UnreadState>("channel-unread", () => ({ channels: {}, total: 0 }));

  async function refresh(): Promise<void> {
    if (_inflight) return _inflight;
    _inflight = (async () => {
      try {
        const data = await $fetch<UnreadState>("/api/hoa/channels/unread");
        state.value = { channels: data?.channels || {}, total: data?.total || 0 };
      } catch {
        // Non-fatal: badges keep their last known values rather than blanking.
      } finally {
        _inflight = null;
      }
    })();
    return _inflight;
  }

  /** Coalesce a burst of realtime events into one refresh. */
  function scheduleRefresh() {
    if (_debounce) clearTimeout(_debounce);
    _debounce = setTimeout(() => {
      _debounce = null;
      void refresh();
    }, REFRESH_DEBOUNCE_MS);
  }

  /**
   * Advance the cursor for a channel and zero its badge optimistically. The
   * optimism matters: the server round-trip is what makes the read durable and
   * cross-device, but the badge should clear the instant you open the channel,
   * not a request later.
   */
  async function markRead(
    channelId?: string | null,
    at?: string | null,
    opts: { keepalive?: boolean } = {}
  ): Promise<void> {
    if (!channelId) return;
    const existing = state.value.channels[channelId];
    const stamp = at || new Date().toISOString();
    // A muted channel was never in the total, so reading it takes nothing off.
    const taken = existing?.count && !existing.muted ? existing.count : 0;
    state.value = {
      channels: { ...state.value.channels, [channelId]: { ...existing, count: 0, lastReadAt: stamp } },
      total: Math.max(0, state.value.total - taken),
    };
    try {
      await $fetch(`/api/hoa/channels/${channelId}/read`, {
        method: "POST",
        body: { last_read_at: stamp },
        // A write flushed as the page goes away must outlive it.
        ...(opts.keepalive ? { keepalive: true } : {}),
      });
    } catch {
      // Non-fatal — the next refresh reconciles against the server's cursor.
    }
  }

  /**
   * Record a mute the server has accepted, without a refetch: the flag on the
   * row, and the channel's count in or out of the total.
   */
  function setMuted(channelId: string, muted: boolean): void {
    const existing = state.value.channels[channelId] ?? { count: 0, lastReadAt: null };
    if (!!existing.muted === muted) return;
    const delta = muted ? -existing.count : existing.count;
    state.value = {
      channels: { ...state.value.channels, [channelId]: { ...existing, muted } },
      total: Math.max(0, state.value.total + delta),
    };
  }

  /**
   * Keep the counts live for as long as the calling scope exists. Safe to call
   * from several components: the underlying subscription is shared and only
   * released when the last caller goes away.
   */
  function watchLive() {
    if (!import.meta.client) return;

    _watchers += 1;
    if (!_release) {
      try {
        const manager = useWebSocketManager();
        const sub = manager.subscribe(
          "hoa_channel_messages",
          // Deliberately unfiltered: this watches for activity ANYWHERE the
          // caller can see, which is the whole point of a roster badge. The
          // poll runs with the user's own token on the server, so Directus
          // already limits it to channels they may read. Newest first, so a
          // new message is inside the polled window however many there are.
          { fields: ["id", "channel", "date_created"], filter: null, sort: ["-date_created"] },
          (eventName) => {
            if (eventName === "init") return;
            scheduleRefresh();
          }
        );
        _release = sub.unsubscribe;
      } catch {
        // Realtime is an enhancement; the mount-time refresh still stands.
        _release = null;
      }
    }

    if (getCurrentScope()) {
      onScopeDispose(() => {
        _watchers = Math.max(0, _watchers - 1);
        if (_watchers === 0 && _release) {
          try {
            _release();
          } catch {
            // Ignore
          }
          _release = null;
          if (_debounce) {
            clearTimeout(_debounce);
            _debounce = null;
          }
        }
      });
    }
  }

  const countFor = (channelId?: string | null): number =>
    channelId ? state.value.channels[channelId]?.count || 0 : 0;

  const lastReadAtFor = (channelId?: string | null): string | null =>
    channelId ? state.value.channels[channelId]?.lastReadAt || null : null;

  const mutedFor = (channelId?: string | null): boolean =>
    channelId ? !!state.value.channels[channelId]?.muted : false;

  const total = computed(() => state.value.total);

  return { state, refresh, markRead, setMuted, watchLive, countFor, lastReadAtFor, mutedFor, total };
}
