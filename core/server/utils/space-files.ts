/**
 * A floor plan's image (docs/spec-spaces.md, "Maps"). A RECORD file, as an
 * idea's photos are (idea-files.ts): filed in the community's Records ›
 * Spaces folder with the `record-space-map` mark, uploaded with the app's
 * token as the sender's, never publicly readable (the public file rule leaves
 * out every `record-` file), counted toward the community's storage, and
 * served only through the asset proxy, which asks `mayOpenSpaceMapFile`:
 *
 *   file → the map whose image it is (hoa_space_maps.image) → whoever runs
 *   spaces in that community, or a member who currently occupies a unit with
 *   a space on that map.
 *
 * Until a map names it, a file is served to no one.
 *
 * The stored name is neutral ("space-map.jpg"): the sender's own file name
 * says nothing a member needs.
 */
import type { H3Event } from "h3";
import { deleteFiles } from "@directus/sdk";
import { imageDimensions, optimizeImageBuffer } from "./image-optimize";
import { storeRecordUpload, type UploadPart } from "./private-uploads";
import { ownLinksFrom, ownUnitLinksSpec } from "./space-reads";
import { canSeeMap, spaceViewerOf } from "#core/shared/spaces/access";
import { MAX_MAP_IMAGE_EDGE, refId } from "#core/shared/spaces/records";

/** What a plan may weigh as sent: the browser resizes, so this is generous. */
// 4 MB: one upload is one Vercel request (4.5 MB at most); the browser redraws a larger plan to fit.
export const MAX_SPACE_MAP_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Store one floor plan (JPEG, PNG or WebP, ≤ 4 MB in, long edge capped at 2400 and re-encoded) as a space-map record file, as the sender's. */
export async function storeSpaceMapImage(orgId: string, userId: string, part: UploadPart | undefined) {
  let stored: Buffer = part?.data ?? Buffer.alloc(0);
  const neutral = part ? { ...part, filename: undefined } : part;
  const file = await storeRecordUpload(orgId, userId, neutral, {
    record: "spaceMap",
    accept: ["jpeg", "png", "webp"],
    maxBytes: MAX_SPACE_MAP_UPLOAD_BYTES,
    missing: "Attach the plan.",
    wrongKind: "A plan has to be a JPEG, PNG or WebP. A PDF page is turned into an image in the browser first.",
    tooBig: "That plan is over 4 MB. Save a smaller copy and try again.",
    fallbackName: "space-map",
    prepare: async (bytes, type, filename) => {
      const optimized = await optimizeImageBuffer(bytes, type, filename, { maxEdge: MAX_MAP_IMAGE_EDGE });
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
 * Delete map images nothing names any more, and give their bytes back to the
 * community's storage counter. Best-effort: with no map naming it a file is
 * served to no one, so a failed delete leaves an orphan, not a leak.
 */
export async function removeSpaceMapFiles(orgId: string, files: readonly FileRef[]): Promise<void> {
  const ids = [...new Set(files.map((f) => (typeof f === "string" ? f : (f?.id ?? null))).filter((v): v is string => !!v))];
  if (!ids.length) return;
  try {
    await getTypedDirectus().request((deleteFiles as any)(ids));
  } catch (e: any) {
    console.error("[spaces] map files not deleted:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    return;
  }
  const freed = files.reduce<number>((n, f) => n + (f && typeof f === "object" ? Number(f.filesize) || 0 : 0), 0);
  if (freed) await addOrgStorageUsage(orgId, -freed);
}

/**
 * True or false when a map names this file; null when none does. True when
 * the caller runs spaces in that map's community, or currently occupies a
 * unit with a space on that map. Two requests: what names the file, then the
 * caller's role context with their unit links and the map's spaces.
 */
export async function mayOpenSpaceMapFile(event: H3Event, fileId: string): Promise<boolean | null> {
  let named: any[];
  try {
    const read = await readItemsBatch({
      named: { collection: "hoa_space_maps", filter: { image: { _eq: fileId } }, fields: ["id", "organization"], limit: 20 },
    });
    named = read.named ?? [];
  } catch {
    return null;
  }
  const byOrg = new Map<string, string[]>();
  for (const map of named) {
    const orgId = refId(map?.organization);
    if (!orgId || !map?.id) continue;
    byOrg.set(orgId, [...(byOrg.get(orgId) ?? []), String(map.id)]);
  }
  if (!byOrg.size) return null;

  const session = await getUserSession(event);
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return false;
  for (const [orgId, mapIds] of byOrg) {
    const { context, rows } = await getRoleContextWith(event, orgId, {
      links: ownUnitLinksSpec(orgId, userId),
      spaces: {
        collection: "hoa_spaces",
        filter: { organization: { _eq: orgId }, map: { _in: mapIds } },
        fields: ["id", "map", "current_unit"],
        limit: -1,
      },
    });
    const viewer = spaceViewerOf(context, userId, ownLinksFrom(rows.links), new Date());
    if (viewer.runs) return true;
    if (mapIds.some((m) => canSeeMap(m, rows.spaces ?? [], viewer))) return true;
  }
  return false;
}
