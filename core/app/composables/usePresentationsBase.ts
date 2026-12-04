/**
 * Where the presentation work pages live for this viewer: under /admin for an
 * admin, under /manage for a property manager or a helper or committee
 * holding the meetings area (docs/spec-delegation.md). The page components
 * are shared; each navigates under the base it was opened from, so a helper
 * never lands on an admin-only page.
 */
export const usePresentationsBase = () => {
  const route = useRoute();
  const managed = computed(() => /\/manage\/(meetings|presentations)(\/|$)/.test(route.path));
  const base = computed(() => (managed.value ? "/manage" : "/admin"));
  return {
    managed,
    /** The meetings work page, on its Presentations tab. */
    list: () => `${base.value}/meetings?tab=presentations`,
    /** The meetings work page, on its Meetings tab. */
    meetings: () => `${base.value}/meetings`,
    editor: (id: string) => `${base.value}/presentations/${id}`,
    /** The full-screen viewer; `present` asks it for full screen. */
    viewer: (id: string, opts: { present?: boolean } = {}) => `/presentations/${id}${opts.present ? "?present=1" : ""}`,
  };
};
