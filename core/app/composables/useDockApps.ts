// useDockApps — what the dock shows: its apps, the open one and their badges.
// One source for the floating dock at every width, including the phone's
// four-and-Apps dock and its Apps card (App/Dock.vue), so the card can never
// list or badge an app differently from the dock it extends.
//
// The apps are the nav registry's entries for this person's layout
// (useNavContext; docs/spec-capability-nav.md): an admin's sections, a
// manager's queue and areas, or the member apps — each filtered by what it
// needs, so nobody is offered an app they cannot open.
import { badgeCountsFor, toAppDef, type AppDef } from "#core/app/composables/useAppNav";
import { isAdminLayout } from "#core/shared/nav/registry";

export function useDockApps() {
  const { activeKeyFor, go } = useAppNav();
  const nav = useNavContext();

  const isOnOrgPage = nav.isOnOrgPage;
  // Both surfaces render only on an org route, where "admin" means admin of
  // the org being VIEWED — never the selected org's role.
  const showAdminUI = computed(() => isOnOrgPage.value && nav.layout.value === "admin");

  // The person's own dock order (per browser; Session 6). The registry still
  // decides WHICH apps appear; the saved order only decides where.
  const registryApps = computed<AppDef[]>(() => nav.entries.value.map(toAppDef));
  const orderPref = useOrderPref("dock-order-v1", computed(() => registryApps.value.map((a) => a.key)));
  // Only an admin's hubs follow a saved order: a member's and a manager's dock
  // keep the registry's grouping by job (DOCK_GROUPS), the same everywhere.
  const apps = computed<AppDef[]>(() => {
    if (!isAdminLayout(nav.layout.value)) return registryApps.value;
    const byKey = new Map(registryApps.value.map((a) => [a.key, a]));
    return orderPref.ordered.value.map((k) => byKey.get(k)).filter((a): a is AppDef => !!a);
  });
  /** Persist a new order for the whole dock (a drag, a keyboard move or an undo). */
  const setOrder = (list: AppDef[]) => orderPref.set(list.map((a) => a.key));
  const activeKey = computed(() => activeKeyFor(apps.value));
  const activeIndex = computed(() => apps.value.findIndex((a) => a.key === activeKey.value));

  // Capabilities (a board seat's Money) and the hat arrive with the server
  // context; ask for it once the dock is on screen.
  onMounted(() => void nav.ready());

  // Per-app unread badges (best-effort). The mapping lives in useAppNav
  // (badgeCountsFor) so no two surfaces can drift.
  const { notifications } = useNotifications();
  const channelUnread = useChannelUnread();
  channelUnread.watchLive();
  onMounted(() => channelUnread.refresh());
  const sendingEmails = useSendingEmails();
  sendingEmails.watchLive(showAdminUI);
  // Pay's badge is what I owe today, read only where the dock shows Pay.
  const chargesDue = useMyChargesDue();
  chargesDue.watchLive(computed(() => apps.value.some((a) => a.key === "pay")));
  const badges = computed<Record<string, number>>(() =>
    badgeCountsFor(
      notifications.value,
      channelUnread.total.value,
      showAdminUI.value ? sendingEmails.count.value : 0,
      chargesDue.count.value
    )
  );
  const totalUnread = computed(() =>
    apps.value.reduce((n, a) => n + (badges.value[a.key] || 0), 0)
  );

  // Every chip wears the person's tint (useAppearance writes --app-accent-*);
  // the colour is read in CSS, so there is nothing per app to hand out.
  return { isOnOrgPage, showAdminUI, apps, activeKey, activeIndex, badges, totalUnread, go, setOrder };
}
