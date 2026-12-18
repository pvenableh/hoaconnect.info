/**
 * GET /api/org/pages/by-slug/:pageSlug?orgId=…|slug=…[&preview=members|owners|tenants|board]
 * — one page with its blocks, for the caller (docs/spec-pages.md, "Routes",
 * "Who sees a page"; Decided 2).
 *
 *   404     a page of another community, an unknown slug, and a page the
 *           caller may not open, alike (no 403 that confirms it exists).
 *   blocks  in order: written blocks as stored, each live block resolved for
 *           the caller by its record's own rule (core/server/utils/page-blocks.ts);
 *           a block they may not see, a switched-off one, one with no record
 *           picked or whose record is gone is left out. A public page gives
 *           written blocks only, to anyone.
 *   editor  `body`: every stored block (switched-off ones too) for the editor;
 *           `missing`: the ids of blocks whose record no longer exists in
 *           this community ("This decision no longer exists").
 *   preview editors only: the page as a member of that audience would see
 *           it, live blocks as samples. `opens: false` when that audience may
 *           not open the page at all (its blocks then empty).
 *
 * One request for the page with the role context; a page with a live block
 * reads its records in one more (page-blocks.ts says why).
 */
import { canOpenPage, PAGE_PREVIEW_AUDIENCES, previewViewer, type PagePreviewAudience } from "#core/shared/pages/access";
import { normalizePageBlocks, pageBlockRefs, writtenBlocksOnly, type PageBlock } from "#core/shared/pages/blocks";
import { isPublicPage, pageNavSlotOf, pageStatusOf, pageVisibilityOf } from "#core/shared/pages/records";
import { requireEditsPages, requireOpensPage } from "#core/server/utils/page-access";
import { coverOut, pageBySlugSpec, pageParam, pagesOrgId, readPagesAs } from "#core/server/utils/page-reads";
import { hasLiveRefs, liveBlockSpecs, previewPageBlocks, resolvePageBlocks, type ResolvedPageBlock } from "#core/server/utils/page-blocks";

/** The blocks whose record is gone, from the live read's rows. Folders are not checked. */
function missingBlockIds(blocks: readonly PageBlock[], rows: Record<string, any[] | undefined>): string[] {
  const has = (key: string, id: string) => (rows[key] ?? []).some((r) => String(r?.id) === id);
  return blocks
    .filter((b) => {
      if (b.type === "decision") return !!b.pollId && !has("dec_poll", b.pollId);
      if (b.type === "ideas") return !!b.categoryId && !has("pi_cats", b.categoryId);
      if (b.type === "documents") return !!b.categoryId && !has("pd_cats", b.categoryId);
      if (b.type === "space_map") return !!b.mapId && !has("ps_maps", b.mapId);
      return false;
    })
    .map((b) => b.id);
}

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const pageSlug = pageParam(event, "pageSlug").toLowerCase();
  const orgId = await pagesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, context, allowed, userId, rows } = await readPagesAs(event, orgId, { page: pageBySlugSpec(orgId, pageSlug) });
  const row = requireOpensPage(rows.page?.[0], viewer);

  let audience: PagePreviewAudience | null = null;
  if (q.preview !== undefined && q.preview !== "") {
    requireEditsPages(viewer, "Previewing a page");
    if (!(PAGE_PREVIEW_AUDIENCES as readonly string[]).includes(String(q.preview))) {
      throw createError({ statusCode: 400, statusMessage: "Preview as members, owners, tenants or the board.", data: { reason: "bad_preview" } });
    }
    audience = q.preview as PagePreviewAudience;
  }

  const body = normalizePageBlocks(row.blocks, { visibility: row.visibility });
  // A public page shows written blocks only, whoever opens it (Decided 2).
  const shown = isPublicPage(row) ? writtenBlocksOnly(body) : body;
  const opens = audience ? canOpenPage({ status: "published", visibility: row.visibility }, previewViewer(audience)) : true;

  // An editor's read covers switched-off blocks too, to flag a gone record.
  const refs = pageBlockRefs(shown, !viewer.edits);
  const live = hasLiveRefs(refs) ? await readItemsBatch(liveBlockSpecs(orgId, userId, refs, { drafts: viewer.edits && !audience })) : {};

  let blocks: ResolvedPageBlock[];
  if (!opens) blocks = [];
  else if (audience) blocks = previewPageBlocks(shown, live, audience);
  else blocks = resolvePageBlocks(shown, live, { userId, context, allowed, now: new Date() });

  const page = {
    id: String(row.id),
    slug: String(row.slug ?? ""),
    title: String(row.title ?? ""),
    intro: row.intro ?? null,
    cover: coverOut(row.cover),
    visibility: pageVisibilityOf(row.visibility) ?? String(row.visibility ?? ""),
    nav_slot: pageNavSlotOf(row.nav_slot) ?? "none",
    nav_icon: row.nav_icon ?? null,
    ...(viewer.edits
      ? { status: pageStatusOf(row.status) ?? String(row.status ?? ""), sort: row.sort ?? null, published_at: row.published_at ?? null, date_updated: row.date_updated ?? null }
      : {}),
  };

  return {
    page,
    blocks,
    canEdit: viewer.edits,
    ...(viewer.edits ? { body, missing: missingBlockIds(body, live) } : {}),
    ...(audience ? { preview: { audience, opens } } : {}),
  };
});
