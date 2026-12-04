/**
 * An idea's photos (docs/spec-ideas.md, "Images are record files"). RECORD
 * files, as a decision's are (decision-files.ts): filed in the community's
 * Records › Ideas folder with the `record-idea` mark, uploaded with the app's
 * token as the sender's, never publicly readable (the public file rule leaves
 * out every `record-` file), and served only through the asset proxy, which
 * asks `mayOpenIdeaFile`:
 *
 *   file → the idea whose image it is (hoa_ideas_images) → the See rule
 *   (`canSeeIdea`): an active member sees an idea that is not hidden;
 *   a hidden idea's images, its author and whoever runs ideas only.
 *
 * Until an idea names it, a file is served to no one.
 *
 * The stored name is neutral ("idea-photo.jpg"), never the sender's own file
 * name: on an anonymous idea that name could say who took the photo.
 */
import type { H3Event } from "h3";
import { deleteFiles } from "@directus/sdk";
import { imageDimensions, optimizeImageBuffer } from "./image-optimize";
import { storeRecordUpload, type UploadPart } from "./private-uploads";
import { canSeeIdea, ideaViewerOf } from "#core/shared/ideas/access";
import { MAX_IDEA_IMAGE_BYTES, refId } from "#core/shared/ideas/records";

export const IDEA_IMAGE_JUNCTION = "hoa_ideas_images";

/** Store one idea photo (JPEG, PNG or WebP, 4 MB at most, capped and re-encoded) as an idea record file, as the sender's. */
export async function storeIdeaImage(orgId: string, userId: string, part: UploadPart | undefined) {
  let stored: Buffer = part?.data ?? Buffer.alloc(0);
  const neutral = part ? { ...part, filename: undefined } : part;
  const file = await storeRecordUpload(orgId, userId, neutral, {
    record: "idea",
    accept: ["jpeg", "png", "webp"],
    maxBytes: MAX_IDEA_IMAGE_BYTES,
    missing: "Attach the photo.",
    wrongKind: "A photo has to be a JPEG, PNG or WebP.",
    tooBig: "That photo is over 4 MB. Save a smaller copy and try again.",
    fallbackName: "idea-photo",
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
 * Delete idea files nothing names any more, and give their bytes back to the
 * community's storage counter. Best-effort: with no idea naming it a file is
 * served to no one, so a failed delete leaves an orphan, not a leak.
 */
export async function removeIdeaFiles(orgId: string, files: readonly FileRef[]): Promise<void> {
  const ids = [...new Set(files.map((f) => (typeof f === "string" ? f : (f?.id ?? null))).filter((v): v is string => !!v))];
  if (!ids.length) return;
  try {
    await getTypedDirectus().request((deleteFiles as any)(ids));
  } catch (e: any) {
    console.error("[ideas] files not deleted:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    return;
  }
  const freed = files.reduce<number>((n, f) => n + (f && typeof f === "object" ? Number(f.filesize) || 0 : 0), 0);
  if (freed) await addOrgStorageUsage(orgId, -freed);
}

/**
 * True or false when an idea names this file; null when none does. True when
 * the caller may see that idea (the See rule, hidden ideas included). Two
 * requests: what names the file, then the caller's role context with the
 * ideas re-read in their own community.
 */
export async function mayOpenIdeaFile(event: H3Event, fileId: string): Promise<boolean | null> {
  let named: any[];
  try {
    const read = await readItemsBatch({
      named: { collection: IDEA_IMAGE_JUNCTION, filter: { directus_files_id: { _eq: fileId } }, fields: ["hoa_ideas_id.id", "hoa_ideas_id.organization"], limit: 20 },
    });
    named = read.named ?? [];
  } catch {
    return null;
  }
  const byOrg = new Map<string, string[]>();
  for (const row of named) {
    const idea = row?.hoa_ideas_id;
    const orgId = refId(idea?.organization);
    if (!orgId || !idea?.id) continue;
    byOrg.set(orgId, [...(byOrg.get(orgId) ?? []), String(idea.id)]);
  }
  if (!byOrg.size) return null;

  const session = await getUserSession(event);
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  for (const [orgId, ideaIds] of byOrg) {
    const { context, rows } = await getRoleContextWith(event, orgId, {
      ideas: {
        collection: "hoa_ideas",
        filter: { id: { _in: ideaIds }, organization: { _eq: orgId } },
        fields: ["id", "status", "is_hidden", "is_anonymous", "user_created"],
        limit: ideaIds.length,
      },
    });
    const viewer = ideaViewerOf(context, userId);
    if ((rows.ideas ?? []).some((idea: any) => canSeeIdea(idea, viewer))) return true;
  }
  return false;
}
