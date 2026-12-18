/**
 * Stamps `directus_files.tone` ("light" or "dark", image-optimize.ts) on a file
 * just stored. Best-effort and metadata only: a missing field (the schema not
 * applied yet), an unreadable image or a failed write never fails the upload.
 */
import { updateFile } from "@directus/sdk";
import { imageTone } from "./image-optimize";

export async function writeFileTone(fileId: string | null | undefined, bytes: Buffer, type: string | undefined | null): Promise<void> {
  if (!fileId || !type || !/^image\/(jpeg|png|webp|avif|tiff)$/i.test(type)) return;
  try {
    const tone = await imageTone(bytes);
    if (!tone) return;
    await getTypedDirectus().request(updateFile(fileId, { tone } as never));
  } catch (e: any) {
    console.warn("[file-tone] not written:", fileId, e?.errors?.[0]?.message ?? e?.message ?? String(e));
  }
}
