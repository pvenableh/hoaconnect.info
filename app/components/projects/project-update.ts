/**
 * Telling residents about a project (docs/plan-contract-to-project.md §6.6):
 * who is offered it, and Write the Update, which saves a draft notice the way
 * the composer saves one and opens it there. Nothing is sent: who gets it and
 * Send stay the person's own, in the composer.
 */
import { computed } from "vue";
import type { UpdateMoment } from "#core/shared/projects/updates";

export function useProjectUpdate() {
  const { isAdminOfCurrentDomain, canWorkArea } = useCurrentDomainAccess();
  const { isEnabled } = useModules();
  const orgId = useScreenOrgId();
  const email = useEmailSystem();
  const { navigateToOrg } = useOrgNavigation();

  /** May send a notice, as the save route admits them. The server decides again. */
  const may = computed(() => isEnabled("projects") && isEnabled("email") && canWorkArea("communications"));

  const ask = async (projectId: string, extra: { made?: boolean; answer?: string } = {}) =>
    (await $fetch<{ moment: UpdateMoment | null }>(`/api/org/projects/${projectId}/updates`, { method: "POST", body: { orgId: orgId.value, ...extra } })).moment;

  /** The draft is saved first, so a failure leaves the question where it was. */
  async function write(projectId: string, moment: UpdateMoment, beforeOpening?: () => void) {
    const saved = await email.saveDraft({
      organizationId: orgId.value!,
      subject: moment.subject,
      content: moment.html,
      emailType: "basic",
      emailClass: "community",
      contentMode: "visual",
      includeBoardFooter: true,
      recipientFilter: "all",
      status: "draft",
    });
    // The draft stands whether or not the answer is stored.
    await ask(projectId, { answer: moment.key }).catch(() => null);
    beforeOpening?.();
    const base = isAdminOfCurrentDomain.value ? "/admin/communications" : "/manage/communications";
    navigateToOrg(`${base}/compose?id=${saved.email.id}`);
  }

  return { may, orgId, ask, write };
}
