/**
 * useNotificationPreferences — the per-category switches, where the member is
 * standing when they want them.
 *
 * The account page has owned these since the unified-preferences work, and it
 * still does. This exists because the moment someone wants to turn a category
 * off is the moment it just interrupted them — in the bell, three clicks and a
 * page away from the toggle. So the bell dropdown carries the same switches,
 * reading and writing the same `notification_preferences` blob through the same
 * endpoint. There is no second store and no local copy of the truth: a change
 * made here is visible on the account page on its next load, and vice versa.
 *
 * The bell dropdown uses only the BELL half (`<category>_bell`). The EMAIL half
 * (`<category>`, plus the master `email_enabled` switch) is here for the
 * Email section of the household page (Phase 3a), which shows the whole picture
 * — community mail, what is always sent, and this matrix — in one place. The
 * digest settings stay on the account page.
 *
 * Saves are optimistic and per-toggle. A switch that waited for a round trip
 * before moving would feel broken; a failed save reverts and says so.
 */

import {
  NOTIFICATION_CATEGORIES,
  OPTIONAL_PAYMENT_NOTICES,
  type NotificationCategory,
  type OptionalPaymentNotice,
} from "#core/shared/notifications/preferences";

const _prefs = ref<Record<string, unknown>>({});
const _emailMaster = ref(true);
const _loaded = ref(false);
const _loading = ref(false);
/** The load on its way, so a switch pressed meanwhile can wait for it. */
let _inflight: Promise<void> | null = null;
/** What the server holds: the base of every save, and what a failed one goes back to. */
let _saved: Record<string, unknown> = {};
/** Saves go one at a time: each sends the whole object, so two at once would undo each other. */
let _queue: Promise<unknown> = Promise.resolve();

export function useNotificationPreferences() {
  /** Load once per session; callers can force a re-read after an external change. */
  async function load(force = false): Promise<void> {
    if (import.meta.server) return;
    if (_inflight) return _inflight;
    if (_loaded.value && !force) return;
    _inflight = read().finally(() => (_inflight = null));
    return _inflight;
  }

  async function read(): Promise<void> {
    _loading.value = true;
    try {
      const r = await $fetch<{
        email_enabled?: boolean;
        notification_preferences?: Record<string, unknown>;
      }>("/api/user/notification-preferences");
      _saved = r?.notification_preferences || {};
      _prefs.value = { ..._saved };
      _emailMaster.value = r?.email_enabled !== false;
      _loaded.value = true;
    } catch {
      // Absent preferences mean every category is on, which is also the
      // fallback the send path uses — so a failed first read shows the truth.
      // `_loaded` stays false, and nothing is saved until a read succeeds.
    } finally {
      _loading.value = false;
    }
  }

  /**
   * Save one switch. The server replaces the whole object, so nothing is sent
   * before the stored one has been read: that erased every other choice.
   * A failure puts back this switch alone, never one pressed after it.
   */
  async function setKey(key: string, enabled: boolean): Promise<boolean> {
    await load();
    if (!_loaded.value) return false;
    _prefs.value = { ..._prefs.value, [key]: enabled };
    const save = _queue.then(async () => {
      const next = { ..._saved, [key]: enabled };
      try {
        await $fetch("/api/user/notification-preferences", {
          method: "PATCH",
          body: { notification_preferences: next },
        });
        _saved = next;
        return true;
      } catch {
        if (_prefs.value[key] === enabled) {
          const back = { ..._prefs.value };
          if (key in _saved) back[key] = _saved[key];
          else delete back[key];
          _prefs.value = back;
        }
        return false;
      }
    });
    _queue = save;
    return save;
  }

  /** Is the bell on for this category? Missing key = on, matching the send path. */
  function bellEnabled(category: NotificationCategory): boolean {
    return _prefs.value[`${category}_bell`] !== false;
  }

  /** Flip one category's bell. Returns false when the save was rolled back. */
  async function setBellEnabled(
    category: NotificationCategory,
    enabled: boolean
  ): Promise<boolean> {
    return setKey(`${category}_bell`, enabled);
  }

  async function toggleBell(category: NotificationCategory): Promise<boolean> {
    return setBellEnabled(category, !bellEnabled(category));
  }

  /** Is email on for this category? Missing key = on, as `emailAllowed` reads it. */
  function emailEnabled(category: NotificationCategory): boolean {
    return _prefs.value[category] !== false;
  }

  /** Flip one category's email. Returns false when the save was rolled back. */
  async function setEmailEnabled(category: NotificationCategory, enabled: boolean): Promise<boolean> {
    return setKey(category, enabled);
  }

  /** Is this payment notice on (email and push)? Missing key = on. */
  function noticeEnabled(notice: OptionalPaymentNotice): boolean {
    return _prefs.value[notice] !== false;
  }

  /** Flip one payment notice. Returns false when the save was rolled back. */
  async function setNoticeEnabled(notice: OptionalPaymentNotice, enabled: boolean): Promise<boolean> {
    return setKey(notice, enabled);
  }

  /** The app's master email switch (`email_enabled`). Returns false when rolled back. */
  async function setEmailMaster(enabled: boolean): Promise<boolean> {
    const previous = _emailMaster.value;
    _emailMaster.value = enabled;
    try {
      await $fetch("/api/user/notification-preferences", {
        method: "PATCH",
        body: { email_enabled: enabled },
      });
      return true;
    } catch {
      _emailMaster.value = previous;
      return false;
    }
  }

  return {
    categories: NOTIFICATION_CATEGORIES,
    prefs: readonly(_prefs),
    isLoading: readonly(_loading),
    load,
    bellEnabled,
    setBellEnabled,
    toggleBell,
    emailMaster: readonly(_emailMaster),
    emailEnabled,
    setEmailEnabled,
    paymentNotices: OPTIONAL_PAYMENT_NOTICES,
    noticeEnabled,
    setNoticeEnabled,
    setEmailMaster,
  };
}
