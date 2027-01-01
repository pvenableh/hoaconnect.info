/**
 * Route middleware for the old Library paths (Rules, Governing Documents, Storage): they redirect to
 * their tab on the Library hub, the admin hub for an admin and the member hub for everyone else.
 */
import { libraryTarget, type LibraryTab } from "#core/shared/nav/library-redirect";

const libraryRedirect = (tab: LibraryTab) =>
  defineNuxtRouteMiddleware(async (to) => {
    await useSelectedOrg(to);
    await useRoleContext(to).load();
    const { isAdminOfCurrentDomain } = useCurrentDomainAccess();
    return navigateTo(
      libraryTarget(to.params.slug as string | undefined, tab, tab === "files" || isAdminOfCurrentDomain.value, to.query),
      { replace: true },
    );
  });

export const redirectToRules = libraryRedirect("rules");
export const redirectToGoverning = libraryRedirect("governing");
export const redirectToFiles = libraryRedirect("files");
