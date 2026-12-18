// server/api/landing/gallery.get.ts
//
// GET /api/landing/gallery?slug=&folder= — the photos of an org's landing
// Gallery section when it shows a storage folder.
//
// No sign-in: the landing is public. So the community's saved settings decide
// what is listed, not the caller: the one folder saved for its gallery, while
// that section is shown, or a contact section that closes on the photo strip.
// Any other request gets an empty list. `folder` only matters to an admin of
// that community, whose builder previews a folder before saving it.
//
// Whoever asks, the folder must be inside the org's own library, and never the
// library itself, Records or Uploads (gallery-folders.ts); private files
// (governing, support and record marks) are left out wherever they are filed.
//
// The photo list is cached ~10 min per folder; the saved settings are read each
// time, so a gallery that is hidden or changed stops listing at once.
import { readItems, readFiles, readFolder } from "@directus/sdk";
import { checkAdminAccess } from "#core/server/utils/admin-auth";
import { getDescendantFolderIds } from "#core/server/utils/org-storage";
import { GOVERNING_FILE_PREFIX } from "#core/shared/governing/files";
import { isPrivateLibraryFolder } from "#core/shared/landing/gallery-folders";
import { RECORD_FILE_PREFIX } from "#core/shared/records/files";
import { SUPPORT_FILE_PREFIX } from "#core/shared/support/attachments";
import { normalizeLandingConfig } from "#core/shared/utils/landing";

interface GalleryImage {
  id: string;
  title: string | null;
  width: number | null;
  height: number | null;
  /** Measured at upload (P3): the dock adapts over the photo. */
  tone: "light" | "dark" | null;
}

const PRIVATE_PREFIXES = [GOVERNING_FILE_PREFIX, SUPPORT_FILE_PREFIX, RECORD_FILE_PREFIX];
const idOf = (v: any): string | null => (v && typeof v === "object" ? v.id : v) || null;

/** True when a folder sits inside the library, outside its private folders. */
async function mayShow(rootId: string, folderId: string): Promise<boolean> {
  const directus = getTypedDirectus();
  let cursor: string | null = folderId;
  for (let i = 0; i < 64 && cursor && cursor !== rootId; i++) {
    const folder: any = await directus.request(readFolder(cursor, { fields: ["id", "name", "parent"] })).catch(() => null);
    if (!folder) return false;
    const parent = idOf(folder.parent);
    if (parent === rootId) return !isPrivateLibraryFolder(folder.name);
    cursor = parent;
  }
  return false; // the library itself, another community's folder, or none
}

const folderImages = defineCachedFunction(
  async (rootId: string, folderId: string): Promise<GalleryImage[]> => {
    if (!(await mayShow(rootId, folderId))) return [];
    const files = (await getTypedDirectus().request(
      readFiles({
        filter: {
          folder: { _in: await getDescendantFolderIds(folderId) },
          type: { _starts_with: "image/" },
          _or: [
            { description: { _null: true } },
            { _and: PRIVATE_PREFIXES.map((prefix) => ({ description: { _nstarts_with: prefix } })) },
          ],
        } as any,
        fields: ["id", "title", "width", "height", "tone"],
        sort: ["-uploaded_on"],
        limit: 60,
      })
    )) as any[];
    return files.map((f) => ({ id: f.id, title: f.title ?? null, width: f.width ?? null, height: f.height ?? null, tone: f.tone === "light" || f.tone === "dark" ? f.tone : null }));
  },
  { name: "landing-gallery", maxAge: 600, getKey: (rootId: string, folderId: string) => `${rootId}:${folderId}` }
);

/** Tone of the hand-picked photos, in the order the admin chose; only ids the saved config lists. */
const pickedImages = defineCachedFunction(
  async (ids: string[]): Promise<GalleryImage[]> => {
    if (!ids.length) return [];
    const files = (await getTypedDirectus().request(
      readFiles({ filter: { id: { _in: ids }, type: { _starts_with: "image/" } } as any, fields: ["id", "title", "width", "height", "tone"], limit: ids.length })
    )) as any[];
    const byId = new Map(files.map((f) => [f.id, f]));
    return ids.flatMap((id) => {
      const f = byId.get(id);
      return f ? [{ id, title: f.title ?? null, width: f.width ?? null, height: f.height ?? null, tone: f.tone === "light" || f.tone === "dark" ? f.tone : null }] : [];
    });
  },
  { name: "landing-gallery-picked", maxAge: 600, getKey: (ids: string[]) => ids.join(",") }
);

export default defineEventHandler(async (event): Promise<{ images: GalleryImage[] }> => {
  const { slug, folder, picked } = getQuery(event);
  if (!slug) return { images: [] };

  const orgs = await getTypedDirectus().request(
    readItems("hoa_organizations", {
      filter: { slug: { _eq: String(slug) } },
      fields: ["id", { settings: ["landing"] }, { folder: ["id"] }],
      limit: 1,
    })
  );
  const org = orgs?.[0] as any;
  const rootId = idOf(org?.folder);
  if (!rootId) return { images: [] };

  const landing = normalizeLandingConfig(org.settings?.landing);
  const shown = landing.blocks.some(
    (b) => b.enabled && (b.type === "gallery" || (b.type === "contact" && b.look === "closing"))
  );
  if (picked && shown && landing.gallery?.source !== "folder") {
    return { images: await pickedImages((landing.gallery?.images ?? []).slice(0, 60)) };
  }
  const saved = shown && landing.gallery?.source === "folder" ? landing.gallery.folder || null : null;

  const asked = folder ? String(folder) : null;
  let wanted = saved;
  if (asked && asked !== saved) {
    wanted = (await checkAdminAccess(event, org.id)).isAdmin ? asked : null;
  }
  return { images: wanted ? await folderImages(rootId, wanted) : [] };
});
