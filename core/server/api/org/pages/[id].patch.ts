/**
 * PATCH /api/org/pages/:id — { orgId|slug, title?, pageSlug?, intro?, cover?,
 * visibility?, status?, navSlot?, navIcon?, blocks? }: edit any field of a
 * page (docs/spec-pages.md, "Routes", "Who sees a page"; Decided 2, 3, 5).
 * The page's address is `pageSlug`, since `slug` names the community.
 *
 * Every field sent is checked against the stored page and the community's
 * other pages, with the values it will have AFTER this write (a visibility and
 * a nav slot changed together are checked together):
 *
 *   title, pageSlug, intro, navIcon   the rules in core/shared/pages/records.ts;
 *                                     a slug another page has is 409.
 *   visibility, status                one of the known values.
 *   navSlot                           `public_menu` only on a public page, so a
 *                                     public page in the menu may not turn
 *                                     non-public unless the slot moves with it
 *                                     (`menu_needs_public`); at most 3 pinned.
 *   blocks                            the body check (`too_many_blocks`,
 *                                     `too_large`, `live_block_on_public`), and
 *                                     every record a block NEWLY names must be
 *                                     this community's (`bad_ref`); a live block
 *                                     with no record yet is allowed. A ref the
 *                                     stored body already had stays, gone or not:
 *                                     the editor flags it.
 *   visibility → public alone         the STORED body is re-checked: a live
 *                                     block there refuses it.
 *   cover, block images               each new file must be a page upload of
 *                                     this community (`bad_file`); a file the
 *                                     page stops naming, and no other page
 *                                     names, is deleted and its bytes given back.
 *
 * `published_at` is set on the first publish only. Who: whoever edits pages
 * (403 for anyone else, 404 for a page of another community). One read
 * request with the role context.
 */
import { updateItem } from "@directus/sdk";
import { checkPageBody, liveBlockOnPublic, normalizePageBlocks, pageBlockRefs, type PageBlock, type PageBlockRefs } from "#core/shared/pages/blocks";
import {
  checkPageIntro,
  checkPageNavIcon,
  checkPageNavSlot,
  checkPageSlug,
  checkPageTitle,
  pageNavSlotOf,
  pageStatusOf,
  pageVisibilityOf,
  refId,
} from "#core/shared/pages/records";
import { requireEditsPages } from "#core/server/utils/page-access";
import { PAGE_FIELDS, pageEditItemOut, pageParam, pagesOrgId, pagesSpec, readPagesAs, refusePage } from "#core/server/utils/page-reads";
import { missingRefs, refCheckSpecs } from "#core/server/utils/page-blocks";
import { assertPageFiles, pageFileIds, removePageFiles } from "#core/server/utils/page-files";

const sent = (raw: any, key: string) => raw && Object.prototype.hasOwnProperty.call(raw, key) && raw[key] !== undefined;

/** The refs in `next` the stored body did not already name. */
function newRefs(next: PageBlockRefs, stored: PageBlockRefs): PageBlockRefs {
  const minus = (a: readonly string[], b: readonly string[]) => a.filter((id) => !b.includes(id));
  return {
    polls: minus(next.polls, stored.polls),
    ideaCategories: minus(next.ideaCategories, stored.ideaCategories),
    allIdeas: next.allIdeas,
    documentCategories: minus(next.documentCategories, stored.documentCategories),
    documentFolders: minus(next.documentFolders, stored.documentFolders),
    maps: minus(next.maps, stored.maps),
  };
}

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const id = pageParam(event);
  const orgId = await pagesOrgId({ orgId: raw?.orgId, slug: raw?.slug });

  // The refs a sent body names are known before the read, so their checks
  // ride in the same request. Which of them are NEW is decided after it.
  const sentBlocks = sent(raw, "blocks") ? normalizePageBlocks(raw.blocks) : null;
  const sentRefs = sentBlocks ? pageBlockRefs(sentBlocks) : null;
  const { viewer, rows } = await readPagesAs(event, orgId, { pages: pagesSpec(orgId), ...(sentRefs ? refCheckSpecs(orgId, sentRefs) : {}) });
  requireEditsPages(viewer, "Editing a page");
  const pages = rows.pages ?? [];
  const row = pages.find((p) => String(p.id) === id);
  if (!row) refusePage(404, "not_found");

  const patch: Record<string, unknown> = {};

  if (sent(raw, "title")) {
    const c = checkPageTitle(raw.title);
    if ("reason" in c) refusePage(400, c.reason);
    patch.title = c.title;
  }
  if (sent(raw, "pageSlug")) {
    const c = checkPageSlug(raw.pageSlug, pages, id);
    if ("reason" in c) refusePage(c.reason === "duplicate_slug" ? 409 : 400, c.reason);
    patch.slug = c.slug;
  }
  if (sent(raw, "intro")) {
    const c = checkPageIntro(raw.intro);
    if ("reason" in c) refusePage(400, c.reason);
    patch.intro = c.intro;
  }
  if (sent(raw, "navIcon")) {
    const c = checkPageNavIcon(raw.navIcon);
    if ("reason" in c) refusePage(400, c.reason);
    patch.nav_icon = c.icon;
  }
  if (sent(raw, "visibility")) {
    const v = pageVisibilityOf(raw.visibility);
    if (!v) refusePage(400, "bad_visibility");
    patch.visibility = v;
  }
  if (sent(raw, "status")) {
    const s = pageStatusOf(raw.status);
    if (!s) refusePage(400, "bad_status");
    patch.status = s;
  }

  const visibility = (patch.visibility as string | undefined) ?? row.visibility;
  if (sent(raw, "navSlot") || sent(raw, "visibility")) {
    const slot = sent(raw, "navSlot") ? raw.navSlot : (pageNavSlotOf(row.nav_slot) ?? "none");
    const c = checkPageNavSlot(slot, visibility, pages, id);
    if ("reason" in c) refusePage(c.reason === "pin_limit" ? 409 : 400, c.reason);
    if (sent(raw, "navSlot")) patch.nav_slot = c.slot;
  }

  const storedBlocks = normalizePageBlocks(row.blocks);
  let blocks: PageBlock[] = storedBlocks;
  if (sentBlocks) {
    const c = checkPageBody(raw.blocks, visibility);
    if ("reason" in c) refusePage(400, c.reason);
    blocks = c.blocks;
    patch.blocks = c.blocks;

    const fresh = newRefs(pageBlockRefs(c.blocks), pageBlockRefs(storedBlocks));
    if (missingRefs(fresh, rows as Record<string, any[] | undefined>).length) refusePage(400, "bad_ref");
    if (fresh.documentFolders.length) {
      const storage = await ensureOrgStorage(orgId);
      for (const folder of fresh.documentFolders) {
        if (!(await isWithinOrgRoot(storage.rootId, folder))) refusePage(400, "bad_ref");
      }
    }
  } else if (sent(raw, "visibility") && liveBlockOnPublic(row.blocks, visibility)) {
    // Only the visibility moves to public: the stored body may not hold a live block.
    refusePage(400, "live_block_on_public");
  }

  let cover: string | null = refId(row.cover);
  if (sent(raw, "cover")) {
    if (raw.cover !== null && (typeof raw.cover !== "string" || !raw.cover.trim())) refusePage(400, "bad_file");
    cover = raw.cover === null ? null : raw.cover.trim();
    patch.cover = cover;
  }

  const before = pageFileIds(row);
  const after = pageFileIds({ cover, blocks });
  if (sent(raw, "cover") || sentBlocks) await assertPageFiles(orgId, after, before);

  if ((patch.status ?? row.status) === "published" && !row.published_at) patch.published_at = new Date().toISOString();

  if (!Object.keys(patch).length) return { page: pageEditItemOut(row), body: storedBlocks };

  const updated: any = await getTypedDirectus().request(
    updateItem("hoa_pages" as any, id, patch as any, { fields: [...PAGE_FIELDS] } as any)
  );

  // Files this page no longer names, and no other page of the community does.
  const elsewhere = new Set(pages.filter((p) => String(p.id) !== id).flatMap((p) => pageFileIds(p)));
  const dropped = before.filter((f) => !after.includes(f) && !elsewhere.has(f));
  if (dropped.length) await removePageFiles(orgId, dropped);

  const page = updated && typeof updated === "object" ? { ...row, ...updated } : { ...row, ...patch };
  return { page: pageEditItemOut(page), body: normalizePageBlocks(page.blocks, { visibility: page.visibility }) };
});
