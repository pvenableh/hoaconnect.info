// plugins/org-slug-sync.client.ts
// Keep the SAVED selection in step with the org you're VIEWING (the URL slug), so
// pages off a community's address open on the one last used. Pages under
// `/{slug}` do not depend on it: they take the address's (useScreenOrgId).
// A community the user is not a member of is never saved.
//
// SSR + first load are handled inside useSelectedOrg (STEP 3.5). This plugin
// covers client-side navigation between orgs — manual links, browser
// back/forward — where memberships are already cached and the membership fetch
// doesn't re-run, so the in-fetch step wouldn't fire.
export default defineNuxtPlugin(async () => {
  const { loggedIn } = useUserSession();
  if (!loggedIn.value) return;

  const route = useRoute();
  const { memberships, savedOrgId, setOrganization, refreshMemberships, readFailures } = await useSelectedOrg();

  // After hydration, so a correction never changes what the server rendered.
  // `immediate`: a first load whose stored selection is another community's (or
  // one this account has left) is corrected too, not only later navigation.
  onNuxtReady(() => {
    // The server's read failed (a token being renewed answers 401): without a list
    // every page here would stay empty until the next navigation. Once more, no loop.
    if (readFailures.value && !memberships.value.length) void refreshMemberships().catch(() => {});
    watch(
      [() => route.params.slug, memberships],
      ([slug]) => {
        const list = (memberships.value as any[]) || [];
        if (!list.length) return;
        const match = slug ? list.find((m: any) => m?.organization?.slug === slug) : null;
        const stale = !list.some((m: any) => m?.organization?.id === savedOrgId.value);
        const id = match?.organization?.id ?? (stale ? list[0]?.organization?.id : null);
        if (id && savedOrgId.value !== id) setOrganization(id);
      },
      { immediate: true }
    );
  });
});
