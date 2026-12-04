/**
 * POST /api/org/pages — { orgId|slug, title, slug? }: a new page
 * (docs/spec-pages.md, "Routes", "Limits"; Decided 3, 4).
 *
 * A draft for members, listed in the pages list once published, empty, last
 * in the order. Its address comes from the title (made unique within the
 * community: "-2", "-3", …) unless one is sent, which must already be a slug
 * and free. The 13th page is refused (409 `page_limit`, with the count and
 * the limit), drafts counted. The author is set in a second write
 * (create-as.ts: an app-token create is stamped with the token's own user).
 *
 * Who: whoever edits pages (admin, or works the `pages` area). One read
 * request with the role context, then the create and its author write.
 */
import { createAs } from "#core/server/utils/create-as";
import {
  DEFAULT_PAGE_NAV_SLOT,
  DEFAULT_PAGE_STATUS,
  DEFAULT_PAGE_VISIBILITY,
  checkPageSlug,
  checkPageTitle,
  decidePageCreate,
  pageLimitFor,
  slugFromTitle,
  uniquePageSlug,
} from "#core/shared/pages/records";
import { requireEditsPages } from "#core/server/utils/page-access";
import { PAGE_FIELDS, pageEditItemOut, pagesOrgId, pagesSpec, readPagesAs, refusePage } from "#core/server/utils/page-reads";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await pagesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows, userId } = await readPagesAs(event, orgId, { pages: pagesSpec(orgId) });
  requireEditsPages(viewer, "Adding a page");
  const pages = rows.pages ?? [];

  const limit = decidePageCreate(pages.length, pageLimitFor(orgId));
  if ("reason" in limit) refusePage(409, "page_limit", { count: limit.count, limit: limit.limit });

  const title = checkPageTitle(raw?.title);
  if ("reason" in title) refusePage(400, title.reason);

  let slug: string;
  if (raw?.pageSlug !== undefined && raw?.pageSlug !== null && raw?.pageSlug !== "") {
    const check = checkPageSlug(raw.pageSlug, pages, null);
    if ("reason" in check) refusePage(check.reason === "duplicate_slug" ? 409 : 400, check.reason);
    slug = check.slug;
  } else {
    slug = uniquePageSlug(slugFromTitle(title.title), pages.map((p) => p.slug));
  }

  const sort = pages.reduce<number>((n, p) => Math.max(n, Number(p.sort) || 0), 0) + 1;
  const created: any = await createAs(
    "hoa_pages",
    {
      organization: orgId,
      title: title.title,
      slug,
      intro: null,
      cover: null,
      visibility: DEFAULT_PAGE_VISIBILITY,
      status: DEFAULT_PAGE_STATUS,
      nav_slot: DEFAULT_PAGE_NAV_SLOT,
      nav_icon: null,
      blocks: [],
      sort,
      published_at: null,
    },
    userId,
    { query: { fields: [...PAGE_FIELDS] } }
  );
  return { page: pageEditItemOut(created), body: [] };
});
