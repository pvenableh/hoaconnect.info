/**
 * GET /api/public/pages/:orgSlug/:pageSlug — a community's PUBLIC page, for
 * anyone, no session (docs/spec-pages.md, "Routes"; Decided 2, 6). What the
 * server-rendered public page (`/[slug]/p/<page>`, step 4) reads.
 *
 * Only a published page whose visibility is public, of a community whose
 * `pages` module is on; anything else, a draft and a members' page included,
 * is the same 404. Written blocks only: any live block the stored body holds
 * is dropped here as well (a public page refuses them on write).
 *
 * What it returns is an allow list (PUBLIC_PAGE_FIELDS), as
 * core/server/utils/public-org.ts is for the community: no id, author,
 * status, sort or dates beyond the first publish and the last edit. Its
 * images come through GET /api/public/page-files/:id.
 *
 * One request: the community and the page, by slug.
 */
import { normalizePageBlocks, writtenBlocksOnly } from "#core/shared/pages/blocks";
import { PUBLIC_PAGE_FIELDS, coverOut, pagesModuleOn } from "#core/server/utils/page-reads";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export default defineEventHandler(async (event) => {
  const orgSlug = String(getRouterParam(event, "orgSlug") ?? "").trim().toLowerCase();
  const pageSlug = String(getRouterParam(event, "pageSlug") ?? "").trim().toLowerCase();
  const notFound = () => createError({ statusCode: 404, statusMessage: "Page not found" });
  if (!SLUG.test(orgSlug) || !SLUG.test(pageSlug) || pageSlug.length > 60) throw notFound();

  const read = await readItemsBatch({
    org: { collection: "hoa_organizations", filter: { slug: { _eq: orgSlug } }, fields: ["id", "modules"], limit: 1 },
    page: {
      collection: "hoa_pages",
      filter: { organization: { slug: { _eq: orgSlug } }, slug: { _eq: pageSlug }, status: { _eq: "published" }, visibility: { _eq: "public" } },
      fields: [...PUBLIC_PAGE_FIELDS],
      limit: 1,
    },
  });
  const org = read.org?.[0];
  const row = read.page?.[0];
  if (!org || !row || !pagesModuleOn(org)) throw notFound();

  return {
    page: {
      slug: String(row.slug ?? ""),
      title: String(row.title ?? ""),
      intro: row.intro ?? null,
      cover: coverOut(row.cover),
      nav_slot: row.nav_slot ?? null,
      nav_icon: row.nav_icon ?? null,
      published_at: row.published_at ?? null,
      updated_at: row.date_updated ?? null,
    },
    blocks: writtenBlocksOnly(normalizePageBlocks(row.blocks, { visibility: "public" })),
  };
});
