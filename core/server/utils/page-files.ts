/**
 * A page's images (docs/spec-pages.md, "Page images"): its cover and the
 * images inside its content blocks. RECORD files, as an idea's photos and a
 * floor plan are (idea-files.ts, space-files.ts): filed in the community's
 * Records › Pages folder with the `record-page` mark, uploaded with the app's
 * token as the sender's, never publicly readable (the public file rule leaves
 * out every `record-` file), counted toward the community's storage, and
 * served only through
 *
 *   - the asset proxy, which asks `mayOpenPageFile`: file → a page of its
 *     community that names it (its cover, or an image in one of its content
 *     blocks, `pageBlockFileIds`) → `canOpenPage` for the caller;
 *   - `GET /api/public/page-files/:id`, which asks `isPublicPageFile`: a
 *     published PUBLIC page names it.
 *
 * A file no page names is served to no one.
 *
 * Which community a file is in: a cover is a column, but a block's image sits
 * inside the page's JSON body, which Directus cannot filter on. The file's own
 * folder answers instead: a page upload is filed in Records › Pages under the
 * community's library root (`hoa_organizations.folder`), so the file's folder
 * and its two parents name the root, and the root names the community. Only
 * that community's pages are then read and scanned.
 *
 * A write may name only this community's page uploads (`assertPageFiles`):
 * otherwise an editor could name another community's file on their own page
 * and have it served by this rule.
 */
import type { H3Event } from "h3";
import { deleteFiles, readFile, readFiles } from "@directus/sdk";
import { optimizeImageBuffer, imageDimensions } from "./image-optimize";
import { storeRecordUpload, type UploadPart } from "./private-uploads";
import { canOpenPage, pageViewerOf } from "#core/shared/pages/access";
import { normalizePageBlocks, pageBlockFileIds } from "#core/shared/pages/blocks";
import { isPublicPage, isPublishedPage, refId } from "#core/shared/pages/records";
import { RECORD_FILE_MARKS, RECORD_FOLDER_KEYS } from "#core/shared/records/files";
import { pagesModuleOn } from "./page-reads";

/** What an image may weigh as sent: the browser resizes, so this is generous. */
// 4 MB: one upload is one Vercel request (4.5 MB at most); the browser redraws a larger photo to fit.
export const MAX_PAGE_IMAGE_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Store one page image (JPEG, PNG or WebP, ≤ 4 MB in, capped and re-encoded) as a page record file, as the sender's. */
export async function storePageImage(orgId: string, userId: string, part: UploadPart | undefined) {
  let stored: Buffer = part?.data ?? Buffer.alloc(0);
  const neutral = part ? { ...part, filename: undefined } : part;
  const file = await storeRecordUpload(orgId, userId, neutral, {
    record: "page",
    accept: ["jpeg", "png", "webp"],
    maxBytes: MAX_PAGE_IMAGE_UPLOAD_BYTES,
    missing: "Attach the image.",
    wrongKind: "An image has to be a JPEG, PNG or WebP.",
    tooBig: "That image is over 4 MB. Save a smaller copy and try again.",
    fallbackName: "page-image",
    prepare: async (bytes, type, filename) => {
      const optimized = await optimizeImageBuffer(bytes, type, filename);
      stored = optimized.bytes;
      return { bytes: optimized.bytes, filename: optimized.filename };
    },
  });
  const size = await imageDimensions(stored);
  await addOrgStorageUsage(orgId, stored.length);
  return { ...file, width: size?.width ?? null, height: size?.height ?? null, bytes: stored.length };
}

type FileRef = { id?: string | null; filesize?: number | string | null } | string | null | undefined;

/**
 * Delete page files nothing names any more, and give their bytes back to the
 * community's storage counter. The bytes are read here (a block names a file
 * by id only). Best-effort: with no page naming it a file is served to no
 * one, so a failed delete leaves an orphan, not a leak.
 */
export async function removePageFiles(orgId: string, files: readonly FileRef[]): Promise<void> {
  const ids = [...new Set(files.map((f) => (typeof f === "string" ? f : (f?.id ?? null))).filter((v): v is string => !!v))];
  if (!ids.length) return;
  const directus = getTypedDirectus();
  let rows: any[];
  try {
    rows = ((await directus.request(
      (readFiles as any)({ filter: { id: { _in: ids }, description: { _eq: RECORD_FILE_MARKS.page } }, fields: ["id", "filesize"], limit: -1 })
    )) ?? []) as any[];
  } catch (e: any) {
    console.error("[pages] files not read for removal:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    return;
  }
  // Only page uploads are deleted: a plain library image a page once named stays.
  const ours = rows.map((r) => String(r.id));
  if (!ours.length) return;
  try {
    await directus.request((deleteFiles as any)(ours));
  } catch (e: any) {
    console.error("[pages] files not deleted:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    return;
  }
  const freed = rows.reduce<number>((n, r) => n + (Number(r?.filesize) || 0), 0);
  if (freed) await addOrgStorageUsage(orgId, -freed);
}

/** Every file a page names: its cover and its content blocks' images. */
export function pageFileIds(row: { cover?: unknown; blocks?: unknown } | null | undefined): string[] {
  if (!row) return [];
  const out = pageBlockFileIds(normalizePageBlocks(row.blocks));
  const cover = refId(row.cover);
  if (cover && !out.includes(cover)) out.unshift(cover);
  return out;
}

/**
 * 400 `bad_file` unless every id in `ids` not in `known` (what the page
 * already names) is a page upload of THIS community: the `record-page` mark,
 * filed in its Records › Pages folder. One request, only when there is a new
 * id to check.
 */
export async function assertPageFiles(orgId: string, ids: readonly string[], known: readonly string[]): Promise<void> {
  const fresh = [...new Set(ids)].filter((id) => !known.includes(id));
  if (!fresh.length) return;
  const refuse = () => {
    throw createError({
      statusCode: 400,
      statusMessage: "An image on this page isn't one of this page's uploads. Upload it again.",
      data: { reason: "bad_file" },
    });
  };
  const storage = await ensureOrgStorage(orgId);
  const folder = storage.map[RECORD_FOLDER_KEYS.page];
  if (!folder) refuse();
  let rows: any[] = [];
  try {
    rows = ((await getTypedDirectus().request(
      (readFiles as any)({
        filter: { id: { _in: fresh }, description: { _eq: RECORD_FILE_MARKS.page }, folder: { _eq: folder } },
        fields: ["id"],
        limit: -1,
      })
    )) ?? []) as any[];
  } catch {
    refuse();
  }
  const found = new Set(rows.map((r) => String(r?.id)));
  if (fresh.some((id) => !found.has(id))) refuse();
}

/** The page fields the file rules read. */
const NAMING_FIELDS = ["id", "organization.id", "organization.modules", "cover", "blocks", "status", "visibility"] as const;

/**
 * The pages that name this file, grouped by community. Two requests: the
 * file with its folder's parents, then the pages of the community whose
 * library root is among them. Empty when the file is not a page upload, is
 * filed with no community, or no page of its community names it.
 */
export async function pagesNamingFile(fileId: string): Promise<Map<string, any[]>> {
  const byOrg = new Map<string, any[]>();
  let file: any;
  try {
    file = await getTypedDirectus().request(
      (readFile as any)(fileId, { fields: ["id", "description", "folder.id", "folder.parent.id", "folder.parent.parent.id"] })
    );
  } catch {
    return byOrg;
  }
  if (file?.description !== RECORD_FILE_MARKS.page) return byOrg;
  const chain: string[] = [];
  for (let f = file?.folder, i = 0; f && i < 3; f = f?.parent, i++) {
    const id = refId(f);
    if (id) chain.push(id);
  }
  // Only the pages of the community the file is filed with: a page of another
  // community naming it (which a write refuses, `assertPageFiles`) gets nothing.
  if (!chain.length) return byOrg;
  let rows: any[];
  try {
    const read = await readItemsBatch({
      pages: { collection: "hoa_pages", filter: { organization: { folder: { _in: chain } } }, fields: [...NAMING_FIELDS], limit: 200 },
    });
    rows = read.pages ?? [];
  } catch {
    return byOrg;
  }
  for (const page of rows) {
    const orgId = refId(page?.organization);
    if (!orgId || !pageFileIds(page).includes(fileId)) continue;
    byOrg.set(orgId, [...(byOrg.get(orgId) ?? []), page]);
  }
  return byOrg;
}

/**
 * True or false when a page names this file; null when none does. True when
 * the caller may open one of the pages naming it (`canOpenPage`: an editor any
 * page, a member a published page whose visibility reaches them, anyone a
 * published public page).
 */
export async function mayOpenPageFile(event: H3Event, fileId: string): Promise<boolean | null> {
  const byOrg = await pagesNamingFile(fileId);
  if (!byOrg.size) return null;
  for (const [orgId, pages] of byOrg) {
    const session = await getUserSession(event);
    const signedIn = !!(session?.user as { id?: string } | undefined)?.id;
    const viewer = signedIn ? pageViewerOf((await getRoleContextWith(event, orgId, {})).context) : pageViewerOf(null);
    if (pages.some((p) => canOpenPage(p, viewer))) return true;
  }
  return false;
}

/**
 * Does a published PUBLIC page name this file, in a community whose `pages`
 * module is on? What the signed-out file route serves.
 */
export async function isPublicPageFile(fileId: string): Promise<boolean> {
  const byOrg = await pagesNamingFile(fileId);
  for (const pages of byOrg.values()) {
    if (pages.some((p) => isPublishedPage(p) && isPublicPage(p) && pagesModuleOn(p.organization))) return true;
  }
  return false;
}
