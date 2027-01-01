/**
 * The App Admin non-member redirect shared by the admin, admin-or-board and
 * manager middleware.
 *
 * An admin of the community in the URL who holds no membership there is an
 * App Administrator. They work there under a stand-in membership (4eb27f86) and
 * stay. Should it not load, there is no community on screen for the page to
 * read: send them to the same page in their own community (query and hash kept).
 *
 * Call only after the guard has admitted the user on an org (slug) route,
 * passing the useSelectedOrg() state the middleware already awaited. Returns
 * the navigation to return from the middleware, or undefined to stay.
 */
import type { RouteLocationNormalized } from "vue-router";
import { toast } from "vue-sonner";
import { nonMemberAdminNotice, nonMemberAdminRedirect } from "#core/shared/domains/org-routes";

type SelectedOrgState = Pick<
  Awaited<ReturnType<typeof useSelectedOrg>>,
  "currentOrg" | "savedOrg" | "memberships" | "isLoading"
>;

export function nonMemberAdminNavigation(
  to: RouteLocationNormalized,
  { currentOrg, savedOrg, memberships, isLoading }: SelectedOrgState,
  pageLabel = "admin page"
) {
  const slug = to.params.slug as string | undefined;
  if (!slug || isLoading.value) return;
  const list = memberships.value as any[];
  if (list.some((m: any) => m?.organization?.slug === slug)) return;

  // The community on screen is already this one: the platform admin's stand-in (4eb27f86,
  // org-on-screen.ts) makes pages read and write the address's community, so there is
  // nothing to send them away from. Before it, "the same page in their own community" was
  // this community's home here, and Setup › Funds was out of reach (6.5's walk).
  if (currentOrg.value?.organization?.slug === slug) return;
  const own = savedOrg.value?.organization;
  if (import.meta.client) toast.info(nonMemberAdminNotice(slug, own, pageLabel));
  return navigateTo(nonMemberAdminRedirect(to.fullPath, slug, own?.slug));
}
