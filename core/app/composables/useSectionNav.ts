// useSectionNav — where a hub (an admin section root) opens, read from the nav
// registry (core/shared/nav/registry.ts, docs/spec-capability-nav.md).
//
// ORDER MATTERS in the registry: the first visible pill in a hub is where its
// root lands (sectionHomeFor), so a hub's main screen is listed first.
import { capabilitiesFor } from "#core/shared/permissions";
import { hubHome, isHub, type NavContext } from "#core/shared/nav/registry";

/** An admin's context with these module toggles: what sectionHomeFor resolves against. */
function adminContext(isEnabled: (module: string) => boolean): NavContext {
  return {
    admin: true,
    capabilities: capabilitiesFor(["admin"]),
    canWork: () => true,
    residency: "none",
    isEnabled,
    orgFlag: () => true,
  };
}

// The route a section slot opens for an admin: its first module-enabled pill
// (a section used to land on a card grid listing the same links as the pills).
// Dashboard and Settings keep a real landing page of their own.
export function sectionHomeFor(
  key: string | null | undefined,
  isEnabled: (module: string) => boolean
): string | null {
  if (!key || !isHub(key)) return null;
  return hubHome(key, adminContext(isEnabled));
}

// The section-root routes that used to render an AdminSectionHub card grid.
// Kept as real routes (bookmarks, org-redirect.global's allowlist, and the
// custom-domain orgScopedRedirect map all point at them) but redirected onto
// the section's home by the `section-home` middleware (`replace: true`).
// Mapped to the hub id. Since the hubs by job (docs/plan-operate-first-ux.md
// §3.2): People's root is Homes', Requests' is Work's, and Records is gone, so
// its root opens Community, where its meetings and documents went.
export const SECTION_ROOT_ROUTES: Record<string, string> = {
  "/admin/people": "people",
  "/admin/reporting": "community",
  "/admin/more": "requests",
};
