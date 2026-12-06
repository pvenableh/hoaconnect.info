// useCalmShell — the person's shell choice and what the rail and page list show
// (calm shell P4b). The floating dock is the default; the rail is opt-in
// (Appearance › Sidebar navigation, stored in app prefs) and only on wide
// screens. Everything listed comes from the nav registry's five-app view.
import { activePage, floorGroups, railItems } from "#core/shared/nav/shell";

/** Rail and list need this much width; below it the dock stays (P4c). */
export const SHELL_MIN_WIDTH = 1024;

export function useCalmShell() {
  const route = useRoute();
  const nav = useNavContext();
  const { buildOrgPath } = useOrgNavigation();
  const { shellRail, shellList, setShell } = useAppearance();

  const wide = ref(false);
  onMounted(() => {
    const mq = window.matchMedia(`(min-width: ${SHELL_MIN_WIDTH}px)`);
    const sync = () => (wide.value = mq.matches);
    sync();
    mq.addEventListener("change", sync);
    onUnmounted(() => mq.removeEventListener("change", sync));
  });

  const active = computed(() => shellRail.value && wide.value && nav.appPages.value.length > 0);
  // The dock asks for the server context (capabilities, the hat) when it mounts;
  // with the dock gone, the shell asks.
  watch(active, (on) => on && void nav.ready(), { immediate: true });

  const current = computed(() => activePage(nav.appPages.value, { path: route.path, query: route.query }, buildOrgPath));
  const activeApp = computed(() => current.value?.app ?? null);
  /** The list on screen: the open app's, or the first app's on a page no app lists. */
  const shownList = computed(
    () => nav.appPages.value.find((a) => a.app.id === activeApp.value) ?? nav.appPages.value[0] ?? null
  );

  return {
    active,
    current,
    activeApp,
    shownList,
    appPages: nav.appPages,
    listOpen: shellList,
    setListOpen: (list: boolean) => setShell({ list }),
    toHref: buildOrgPath,
    railItemsFor: (badges: Record<string, number>) => railItems(nav.appPages.value, buildOrgPath, badges),
    floorGroupsFor: (badges: Record<string, number>) =>
      shownList.value ? floorGroups(shownList.value, buildOrgPath, badges) : [],
  };
}
