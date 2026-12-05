/**
 * GET /api/org/pages/folders?orgId|slug — the community's library folders, for
 * the documents block's folder picker (docs/spec-pages.md, "Pages": "a record
 * picker (… document category or folder)").
 *
 * The picker used to read `directus_folders` with the caller's own token, and
 * that read answers top-level folders only, so no subfolder could be chosen.
 * This reads the tree under the community's root with the app token, one
 * request per level, and leaves out Records (record files are not library
 * documents). The editor builds the labels from `parent`.
 *
 * Who: whoever edits pages; the role context's own read decides.
 */
import { readFolders } from "@directus/sdk";
import { requireEditsPages } from "#core/server/utils/page-access";
import { pagesOrgId, readPagesAs } from "#core/server/utils/page-reads";

/** Deep enough for any library; a cycle cannot run away. */
const MAX_DEPTH = 8;

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await pagesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer } = await readPagesAs(event, orgId, {});
  requireEditsPages(viewer, "Choosing a folder");

  const { rootId } = await ensureOrgStorage(orgId);
  const parentOf = (f: any): string | null => (typeof f.parent === "string" ? f.parent : (f.parent?.id ?? null));
  const folders: { id: string; name: string; parent: string }[] = [];
  const seen = new Set<string>([rootId]);
  let frontier = [rootId];
  for (let depth = 0; depth < MAX_DEPTH && frontier.length; depth++) {
    const rows = ((await getTypedDirectus().request(
      (readFolders as any)({ filter: { parent: { _in: frontier } }, fields: ["id", "name", "parent"], limit: -1 })
    )) ?? []) as any[];
    const next: string[] = [];
    for (const f of rows) {
      const id = String(f.id);
      const parent = parentOf(f);
      if (!parent || seen.has(id)) continue;
      if (parent === rootId && String(f.name) === "Records") continue;
      seen.add(id);
      folders.push({ id, name: String(f.name ?? ""), parent });
      next.push(id);
    }
    frontier = next;
  }
  return { root: rootId, folders };
});
