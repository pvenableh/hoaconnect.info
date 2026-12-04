/**
 * GET /api/org/pages?orgId=…|slug=… — the community's pages for the caller
 * (docs/spec-pages.md, "Routes", "Nav"; Decided 5).
 *
 *   pages    the pages list (`/[slug]/pages`): the PUBLISHED pages the caller
 *            reaches as a member, with a nav slot other than `none`, in sort
 *            order. Title, slug, intro, icon, nav slot; no bodies. Drafts are
 *            never listed here, an editor's included: they are in `edit`.
 *   pinned   the listed pages pinned to the member nav, at most 3, for the
 *            layouts to hand to `pinnedPageEntries`.
 *   edit     whoever edits pages only: every page with its status,
 *            visibility, block count, cover, author and dates, and the count
 *            against the limit.
 *
 * One request: the pages ride with the role context.
 */
import { canEditPages, listedPagesFor } from "#core/shared/pages/access";
import { MAX_PINNED_PAGES, pageLimitFor } from "#core/shared/pages/records";
import { pageEditItemOut, pageListItemOut, pagesOrgId, pagesSpec, readPagesAs } from "#core/server/utils/page-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await pagesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readPagesAs(event, orgId, { pages: pagesSpec(orgId) });
  const all = rows.pages ?? [];

  // The nav's list: as a member sees it, so an editor's drafts stay out of it.
  const listed = listedPagesFor(all, { ...viewer, edits: false }).map(pageListItemOut);
  const pinned = listed.filter((p) => p.nav_slot === "pinned").slice(0, MAX_PINNED_PAGES);

  const canEdit = canEditPages(viewer);
  return {
    pages: listed,
    pinned,
    canEdit,
    ...(canEdit ? { edit: { pages: all.map(pageEditItemOut), count: all.length, limit: pageLimitFor(orgId) } } : {}),
  };
});
