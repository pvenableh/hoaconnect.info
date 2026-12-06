// useCalmShell — what the shell shows (calm shell): the rail and page list on
// wide screens, a tab bar below. Everything listed comes from the nav
// registry's five-app view; only the page list's open state is the person's.
import { activePage, floorGroups, railItems } from "#core/shared/nav/shell";

/** Rail and list need this much width; below it the tab bar and sheet (P4c). */
export const SHELL_MIN_WIDTH = 1024;

export function useCalmShell() {
  const route = useRoute();
  const nav = useNavContext();
  const { buildOrgPath } = useOrgNavigation();
  const { shellList, setShell } = useAppearance();

  // null until the window is read, so the server and first paint show neither.
  const wide = ref<boolean | null>(null);
  onMounted(() => {
    const mq = window.matchMedia(`(min-width: ${SHELL_MIN_WIDTH}px)`);
    const sync = () => (wide.value = mq.matches);
    sync();
    mq.addEventListener("change", sync);
    onUnmounted(() => mq.removeEventListener("change", sync));
  });

  const enabled = computed(() => wide.value !== null && nav.appPages.value.length > 0);
  /** Rail and page list (wide). */
  const active = computed(() => enabled.value && wide.value === true);
  /** Tab bar and page-list sheet (below that). */
  const compact = computed(() => enabled.value && wide.value === false);
  // Capabilities (a board seat's Money) and the hat arrive with the server
  // context; ask for it once the shell is on screen.
  onMounted(() => void nav.ready());

  const current = computed(() => activePage(nav.appPages.value, { path: route.path, query: route.query }, buildOrgPath));
  const activeApp = computed(() => current.value?.app ?? null);
  /** The list on screen: the open app's, or the first app's on a page no app lists. */
  const shownList = computed(
    () => nav.appPages.value.find((a) => a.app.id === activeApp.value) ?? nav.appPages.value[0] ?? null
  );

  return {
    enabled,
    active,
    compact,
    phoneApps: nav.phoneApps,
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
