/**
 * Where the Decisions pages live (docs/spec-decisions.md, "Pages"): the list
 * and each decision's page under `/polls` for everyone who sees them, and the
 * editor under `/admin/polls` for an admin or a board seat, or `/manage/polls`
 * for a property manager or helper holding the `feedback` area. The editor
 * component is shared; it navigates under the base it was opened from, so a
 * helper never lands on an admin-only page. The module key stays `polls`.
 */
export const useDecisionsBase = () => {
  const route = useRoute();
  const { isAdminOfCurrentDomain, isBoardMemberOfCurrentDomain } = useCurrentDomainAccess();
  const onManage = computed(() => /\/manage\/polls(\/|$)/.test(route.path));
  // From /polls: an admin or a board seat edits under /admin (admin-or-board);
  // anyone else who runs decisions works the `feedback` area under /manage.
  const managed = computed(() => onManage.value || (!isAdminOfCurrentDomain.value && !isBoardMemberOfCurrentDomain.value));
  return {
    managed,
    list: () => "/polls",
    page: (id: string) => `/polls/${id}`,
    /** The editor: `new` for a decision not yet created. */
    editor: (id: string) => `${managed.value ? "/manage" : "/admin"}/polls/${id}`,
  };
};
