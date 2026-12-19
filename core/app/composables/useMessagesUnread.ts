/**
 * The Messages badge: one number (docs/plan-inbox-and-presence.md §2.3).
 *
 * Unread follow rows (records whose thread moved since I last read it, not
 * muted) plus channel unread (the board room and direct messages, from
 * `useChannelUnread`). `useShellBadges` and `useAppBadge` read `total`, so the
 * rail, the tab bar and the app icon agree.
 *
 * The follow half rides the shared realtime feed: one subscription to my own
 * `hoa_thread_follows` rows that are unread and not muted (the read permission
 * gives me id, unread, muted on my rows and nothing else), so its row count is
 * the number. No extra request on load: the feed's next tick answers it.
 */

/** Unread follow rows that count toward the badge. Pure, for the tests. */
export function countUnreadFollows(rows: readonly { unread?: boolean | null; muted?: boolean | null }[]): number {
  return rows.filter((r) => r.unread === true && r.muted !== true).length;
}

/** The Messages number: unread follow rows plus channel unread. */
export function messagesUnreadTotal(followUnread: number, channelUnread: number): number {
  const n = (v: number) => Math.max(0, Math.floor(Number(v) || 0));
  return n(followUnread) + n(channelUnread);
}

/** id → still counted. Module-level so every consumer reads one map. */
let _release: (() => void) | null = null;
let _watchers = 0;

export function useMessagesUnread() {
  const follows = useState<Record<string, true>>("messages-unread-follows", () => ({}));
  const channels = useChannelUnread();

  const followUnread = computed(() => Object.keys(follows.value).length);
  const total = computed(() => messagesUnreadTotal(followUnread.value, channels.total.value));

  function apply(event: string, rows: any[]) {
    const next = event === "init" ? {} : { ...follows.value };
    for (const r of rows ?? []) {
      // A delete carries bare keys; the other events carry rows.
      const key = r != null && typeof r === "object" ? r.id : r;
      const id = key == null ? null : String(key);
      if (!id) continue;
      if (event !== "delete" && countUnreadFollows([r]) === 1) next[id] = true;
      else delete next[id];
    }
    follows.value = next;
  }

  /** Take a row off the badge now, ahead of the feed (the inbox's Mark read and Stop following). */
  function clearFollow(followId: string) {
    if (!follows.value[followId]) return;
    const next = { ...follows.value };
    delete next[followId];
    follows.value = next;
  }

  /** Keep both halves live for as long as the calling scope exists. */
  function watchLive() {
    channels.watchLive();
    if (!import.meta.client) return;
    _watchers += 1;
    if (!_release) {
      try {
        const sub = useWebSocketManager().subscribe(
          "hoa_thread_follows",
          // The permission already limits it to my rows. Every community I am in counts,
          // as channel unread does.
          { fields: ["id", "unread", "muted"], filter: { unread: { _eq: true }, muted: { _eq: false } }, sort: null },
          // A row that stops matching the filter arrives as a delete.
          (event, rows) => apply(event, rows)
        );
        _release = sub.unsubscribe;
      } catch {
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
        }
      });
    }
  }

  return { total, followUnread, channelUnread: channels.total, refresh: channels.refresh, watchLive, clearFollow };
}
