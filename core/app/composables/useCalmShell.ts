// useCalmShell — what the shell shows (calm shell): the rail and floor strip on
// wide screens, a tab bar below. Everything listed comes from the nav
// registry's five-app view.
import { activePage, floorGroups, railItems } from "#core/shared/nav/shell";

export function useCalmShell() {
  const route = useRoute();
  const nav = useNavContext();
  const { buildOrgPath } = useOrgNavigation();

  // null until the window is read, so the server and first paint show neither.
  // `wide` (1024px and up) gets the rail and strip; below it, tab bar and sheet.
  const { widthClass, measured } = useWidthClass();
  const wide = computed(() => (measured.value ? widthClass.value === "wide" : null));

  const enabled = computed(() => wide.value !== null && nav.appPages.value.length > 0);
  /** Rail and floor strip (wide). */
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
    toHref: buildOrgPath,
    railItemsFor: (badges: Record<string, number>) => railItems(nav.appPages.value, buildOrgPath, badges),
    floorGroupsFor: (badges: Record<string, number>) =>
      shownList.value ? floorGroups(shownList.value, buildOrgPath, badges) : [],
  };
}
