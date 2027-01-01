/**
 * Route middleware for the old Board Room path: it redirects to the Meetings hub with "Plan with the assistant"
 * open (`?plan=1`), the admin hub for an admin and the member hub for a seat. The query is kept.
 */
import { boardroomTarget } from "#core/shared/nav/meetings-redirect";

export const redirectFromBoardroom = defineNuxtRouteMiddleware(async (to) => {
  await useSelectedOrg(to);
  await useRoleContext(to).load();
  const { isAdminOfCurrentDomain } = useCurrentDomainAccess();
  return navigateTo(boardroomTarget(to.params.slug as string | undefined, !!isAdminOfCurrentDomain.value, to.query), {
    replace: true,
  });
});
