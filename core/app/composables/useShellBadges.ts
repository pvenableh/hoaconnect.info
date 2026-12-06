// Unread counts for the rail and page list: the dock's own mapping
// (badgeCountsFor), read only while the rail shows (the dock reads them itself).
import { badgeCountsFor } from "#core/app/composables/useAppNav";

export function useShellBadges(active: Ref<boolean>) {
  const nav = useNavContext();
  const { notifications } = useNotifications();
  const channelUnread = useChannelUnread();
  channelUnread.watchLive();
  const sendingEmails = useSendingEmails();
  sendingEmails.watchLive(computed(() => active.value && nav.layout.value === "admin"));
  const chargesDue = useMyChargesDue();
  chargesDue.watchLive(
    computed(() => active.value && nav.appPages.value.some((a) => a.groups.some((g) => g.entries.some((e) => e.id === "pay"))))
  );
  watch(active, (on) => on && void channelUnread.refresh(), { immediate: true });

  const badges = computed<Record<string, number>>(() =>
    active.value
      ? badgeCountsFor(
          notifications.value,
          channelUnread.total.value,
          nav.layout.value === "admin" ? sendingEmails.count.value : 0,
          chargesDue.count.value
        )
      : {}
  );
  return { badges };
}
