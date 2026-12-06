/**
 * Pinned pages as member nav entries (docs/spec-pages.md, "Nav"; Decided 5).
 *
 * The registry (registry.ts) stays static. A community's pinned pages are
 * data, so the layouts append them after the registry's own entries: this
 * turns the viewer's pinned pages, ALREADY filtered by the server to those
 * they may open, into `NavEntry` values.
 *
 *   id     "page:<slug>"
 *   path   "/p/<slug>"  (org-relative, Decided 7)
 *   needs  the `pages` module only: `nav-gate` lets /p/* through on the
 *          module, and the page route does the visibility check (a page the
 *          viewer may not open is a 404)
 *
 * At most MAX_PINNED_PAGES, in `sort` order; a page not pinned, or with a slug
 * that is not a slug, is left out. Repeated slugs give one entry.
 *
 * Pure: no Vue, no Directus.
 */
import type { NavEntry } from "./registry";
import { byPageOrder } from "../pages/access";
import { isPageSlug, MAX_PINNED_PAGES, pageNavSlotOf, type PageRow } from "../pages/records";

export const PAGE_MODULE = "pages";
export const PAGE_ENTRY_PREFIX = "page:";
export const DEFAULT_PAGE_ICON = "file-text";

export type PinnedPage = Pick<PageRow, "slug" | "title" | "nav_icon" | "nav_slot" | "sort" | "intro">;

/** The id a pinned page's entry carries. */
export function pageEntryId(slug: string): string {
  return `${PAGE_ENTRY_PREFIX}${slug}`;
}

/** The org-relative path of a page. */
export function pagePath(slug: string): string {
  return `/p/${slug}`;
}

/** Is this nav entry a pinned page's (not the registry's)? */
export function isPageEntryId(id: string): boolean {
  return id.startsWith(PAGE_ENTRY_PREFIX);
}

/** The viewer's pinned pages as nav entries, at most 3. */
export function pinnedPageEntries(pages: readonly PinnedPage[]): NavEntry[] {
  const out: NavEntry[] = [];
  const seen = new Set<string>();
  for (const page of [...pages].sort(byPageOrder)) {
    if (out.length >= MAX_PINNED_PAGES) break;
    if (pageNavSlotOf(page.nav_slot) !== "pinned") continue;
    const slug = page.slug;
    if (!isPageSlug(slug) || seen.has(slug)) continue;
    seen.add(slug);
    const label = (page.title ?? "").trim() || slug;
    out.push({
      id: pageEntryId(slug),
      // Pinned pages are the community's own words: Community / Publish, like Pages.
      app: "community",
      group: "publish",
      kind: "operate",
      label,
      icon: page.nav_icon?.trim() || DEFAULT_PAGE_ICON,
      path: pagePath(slug),
      needs: [{ module: PAGE_MODULE }],
      ...(page.intro?.trim() ? { description: page.intro.trim() } : {}),
    });
  }
  return out;
}
