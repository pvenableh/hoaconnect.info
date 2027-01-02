/**
 * Who is offered the paper wizard (docs/plan-contract-to-project.md §3, choice
 * 1), as requirePaperWizard (core/server/utils/project-access.ts) admits them:
 * whoever may write any project, every board seat, and a team lead on their own
 * teams' projects. The server decides again.
 */
import { computed, ref, watch } from "vue";

export function usePaperWizardAccess() {
  const { isAdminOfCurrentDomain, isBoardMemberOfCurrentDomain, canWorkArea } = useCurrentDomainAccess();
  const { can, is, load } = useCapabilities();
  const { can: canUseAi } = useAiAccess();
  const { isEnabled } = useModules();
  const { user } = useUserSession();
  const orgId = useScreenOrgId();
  const { list } = useDirectusItems("hoa_team_members");

  // The one write also saves the vendor and its paper.
  const on = computed(() => isEnabled("projects") && isEnabled("vendors"));
  const anyProject = computed(() => isAdminOfCurrentDomain.value || isBoardMemberOfCurrentDomain.value || canWorkArea("projects"));
  const leads = computed(() => on.value && !anyProject.value && is("team_lead"));

  /** The teams a lead may use it for. Read for a lead only. */
  const leadTeams = ref<Array<{ id: string; name: string }>>([]);
  if (!import.meta.server) {
    void load();
    watch(
      [leads, orgId],
      async ([lead, org]) => {
        leadTeams.value = [];
        const me = (user.value as { id?: string } | null)?.id;
        if (!lead || !org || !me) return;
        try {
          const rows = await list({ fields: ["team.id", "team.name"], filter: { organization: { _eq: org }, user: { _eq: me }, role: { _eq: "lead" } }, limit: 50 });
          if (org === orgId.value) leadTeams.value = rows.map((r: any) => r.team).filter((t: any) => t?.id).map((t: any) => ({ id: String(t.id), name: t.name || "Team" }));
        } catch {
          // Without their teams nothing is offered; the page works as it did.
        }
      },
      { immediate: true },
    );
  }

  return {
    isAdmin: isAdminOfCurrentDomain,
    anyProject,
    leadTeams,
    /** May start it with no project yet. */
    may: computed(() => on.value && (anyProject.value || leadTeams.value.length > 0)),
    /** May add to a project of this team. */
    mayOn: (team: string | null | undefined) => on.value && (anyProject.value || (!!team && leadTeams.value.some((t) => t.id === team))),
    /** The vendor directory's search needs money:enter and Expenses; anyone else types the name. */
    picksVendor: computed(() => isEnabled("expenses") && (isAdminOfCurrentDomain.value || can("money:enter"))),
    canRead: computed(() => canUseAi("assistant")),
  };
}
export type PaperWizardAccess = ReturnType<typeof usePaperWizardAccess>;
