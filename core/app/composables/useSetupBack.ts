// useSetupBack — Back for a page the setup checklist's go-live rows open
// (Opening balances, Launch letter). While the community is setting up the admin
// came from the checklist, so Back goes there; once it runs, to the page's home.
// `launched_at` rides on an admin's copy of the org (useNavContext's `state`).
export function useSetupBack(path: string, label: string) {
  const { buildOrgPath } = useOrgNavigation();
  const { activeHoa } = useActiveHoa();
  const settingUp = computed(() => {
    const org = activeHoa.value as { admin_view?: boolean; launched_at?: string | null } | null;
    return !!org?.admin_view && !org.launched_at;
  });
  return computed(() => (settingUp.value ? { to: buildOrgPath("/"), label: "Checklist" } : { to: buildOrgPath(path), label }));
}
