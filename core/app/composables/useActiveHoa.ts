// composables/useActiveHoa.ts
// Supports path-based routing (slug) for organization context
export const useActiveHoa = () => {
  const activeHoa = useState<any>("activeHoa", () => null);
  // Host-derived only — owned by domain-detector.global, which sets it from the
  // request Host on every route. Loading an org (a slug route on the main app
  // host) must NOT flip it; app.hoaconnect.info/605-lincoln is the main host.
  const isCustomDomain = useState("isCustomDomain", () => false);
  const isLoading = useState("hoaLoading", () => false);
  // On the server a bare $fetch drops the visitor's cookie, so an admin would
  // get the public answer (no `admin_view`, no `launched_at`) and the nav could
  // not tell setting up from running after a hard load. useRequestFetch forwards
  // the request's headers there and is plain $fetch in the browser. The admin
  // answer is `private, no-store` (api/hoa/find), and no route rule caches pages.
  const requestFetch = useRequestFetch();

  const fetchActiveHoa = async (slug?: string | null) => {
    // If no slug provided, clear and return
    if (!slug) {
      activeHoa.value = null;
      return null;
    }

    // Only fetch if we haven't already loaded this slug
    if (activeHoa.value?.slug === slug) {
      return activeHoa.value;
    }

    isLoading.value = true;

    try {
      const response = await requestFetch("/api/hoa/find", {
        query: { slug },
      });

      activeHoa.value = response || null;

      return activeHoa.value;
    } catch (error) {
      console.error("No HOA found for slug:", slug);
      activeHoa.value = null;
      return null;
    } finally {
      isLoading.value = false;
    }
  };

  const clearActiveHoa = () => {
    activeHoa.value = null;
  };

  /**
   * Shallow-merge fresh fields into the cached active org so anything reading
   * `activeHoa` (the dock, nav, module gates) updates without a route change or
   * reload. No-op when no org is loaded; ignored when `patch.id` names a
   * different org than the one in context. Pass only the fields you changed —
   * merging a whole settings-page payload could clobber server-side expansions.
   */
  const patchActiveHoa = (patch: Record<string, any> | null | undefined) => {
    if (!patch || !activeHoa.value) return;
    if (patch.id && activeHoa.value.id && patch.id !== activeHoa.value.id) return;
    activeHoa.value = { ...activeHoa.value, ...patch };
  };

  return {
    activeHoa: computed(() => activeHoa.value),
    isCustomDomain: computed(() => isCustomDomain.value),
    isLoading: computed(() => isLoading.value),
    fetchActiveHoa,
    clearActiveHoa,
    patchActiveHoa,
  };
};
