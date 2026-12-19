// Unread counts for the rail, tab bar and page list (badgeCountsFor), read
// only while the shell shows.
import { badgeCountsFor } from "#core/app/composables/useAppNav";

export function useShellBadges(active: Ref<boolean>) {
  const nav = useNavContext();
  const { notifications } = useNotifications();
  // Messages is one number: unread follow rows plus channel unread (plan-inbox-and-presence §2.3).
  const messagesUnread = useMessagesUnread();
  messagesUnread.watchLive();
  const sendingEmails = useSendingEmails();
  sendingEmails.watchLive(computed(() => active.value && nav.layout.value === "admin"));
  const chargesDue = useMyChargesDue();
  chargesDue.watchLive(
    computed(() => active.value && nav.appPages.value.some((a) => a.groups.some((g) => g.entries.some((e) => e.id === "pay"))))
  );
  watch(active, (on) => on && void messagesUnread.refresh(), { immediate: true });

  const badges = computed<Record<string, number>>(() =>
    active.value
      ? badgeCountsFor(
          notifications.value,
          messagesUnread.total.value,
          nav.layout.value === "admin" ? sendingEmails.count.value : 0,
          chargesDue.count.value
        )
      : {}
  );
  return { badges };
}
