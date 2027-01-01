/**
 * project-staff — whoever works projects opens a project on its staff page.
 * The bell, the inbox and shared links all point at the residents' page.
 *
 * A middleware, not a redirect in the page's setup: a page that waits there on
 * its own navigation never finishes mounting, and the staff page came up blank.
 */
import { routeAllowed } from "#core/shared/nav/registry";

export default defineNuxtRouteMiddleware(async (to) => {
  const { loggedIn } = useUserSession();
  if (!loggedIn.value || !to.params.slug || !to.params.id) return;
  await useSelectedOrg(to);
  const nav = useNavContext();
  await useRoleContext(to).load();
  const staffPath = `/admin/projects/${to.params.id as string}`;
  if (routeAllowed(staffPath, nav.ctx.value))
    return navigateTo({ path: `/${to.params.slug as string}${staffPath}`, query: to.query, hash: to.hash }, { replace: true });
});
