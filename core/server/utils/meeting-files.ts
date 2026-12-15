/**
 * Mark the files the app attaches to a meeting `record-meeting`
 * (core/shared/meetings/files.ts says which and why), so an image follows the
 * meeting's audience like a PDF does: the public file rule leaves it out and
 * the asset proxy asks `mayOpenMeetingFile`.
 *
 * Called where a meeting's notice, recording or attachment is set: the HOA
 * Admin write through `/api/directus/items` (items.post.ts). The marking is
 * done with the app's token, after the meeting row is written.
 *
 * Two reads, however many files: the files themselves, then one batch over
 * every other collection that names a file (file-owner.ts).
 */
import { deleteFiles, readFiles, readItems, updateFiles } from "@directus/sdk";
import {
  planMeetingFileMarks,
  MEETING_FILE_MARK,
  MAX_MEETING_IMAGE_BYTES,
  MAX_MEETING_PDF_BYTES,
  type MeetingFileMarkPlan,
} from "#core/shared/meetings/files";
import { storeRecordUpload, uploadKindOf, type UploadPart } from "./private-uploads";
import { optimizeImageBuffer } from "./image-optimize";
import { DIRECT_OWNERS, JUNCTION_OWNERS } from "./file-owner";
import type { BatchSpec } from "./directus-graphql";

const MEETING_TABLES = new Set(["hoa_meetings", "hoa_meetings_files", "hoa_meeting_papers"]);

/** For each file id, the collections other than the meeting tables that name it. */
export async function filesNamedElsewhere(ids: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const specs: Record<string, BatchSpec> = {};
  const fieldOf: Record<string, { collection: string; field: string }> = {};
  DIRECT_OWNERS.filter((o) => !MEETING_TABLES.has(o.collection)).forEach((o, i) => {
    const key = `d${i}`;
    specs[key] = { collection: o.collection, filter: { [o.field]: { _in: [...ids] } }, fields: [o.field], limit: -1 };
    fieldOf[key] = o;
  });
  JUNCTION_OWNERS.filter((o) => !MEETING_TABLES.has(o.collection)).forEach((o, i) => {
    const key = `j${i}`;
    specs[key] = { collection: o.collection, filter: { directus_files_id: { _in: [...ids] } }, fields: ["directus_files_id"], limit: -1 };
    fieldOf[key] = { collection: o.collection, field: "directus_files_id" };
  });
  const rows = await readItemsBatch(specs);
  for (const [key, list] of Object.entries(rows)) {
    const { collection, field } = fieldOf[key]!;
    for (const row of list ?? []) {
      const v = row?.[field];
      const id = typeof v === "string" ? v : (v?.id ?? null);
      if (id) out.set(id, [...(out.get(id) ?? []), collection]);
    }
  }
  return out;
}

/**
 * Mark the meeting files among `ids` that should carry the mark. Never throws:
 * an unmarked file is served as it was before, so a failure is logged, not
 * turned into a failed meeting save.
 */
export async function markMeetingFiles(ids: readonly (string | null | undefined)[]): Promise<MeetingFileMarkPlan | null> {
  const list = [...new Set(ids.filter((v): v is string => typeof v === "string" && !!v))];
  if (!list.length) return null;
  try {
    const directus = getTypedDirectus();
    const [files, shared] = await Promise.all([
      directus.request(readFiles({ filter: { id: { _in: list } }, fields: ["id", "description"], limit: -1 } as never)) as Promise<unknown>,
      filesNamedElsewhere(list),
    ]);
    const plan = planMeetingFileMarks((files ?? []) as Array<{ id: string; description?: string | null }>, shared);
    if (plan.mark.length) {
      await directus.request(updateFiles(plan.mark, { description: MEETING_FILE_MARK } as never));
    }
    return plan;
  } catch (e: any) {
    console.error("[meetings] files not marked:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    return null;
  }
}

// ── Attachments uploaded in the editor ──────────────────────────────────────

/**
 * Store one attachment (a PDF, or a JPEG, PNG or WebP, capped and re-encoded)
 * as a meeting record file in Records › Meetings, marked `record-meeting`, as
 * the sender's. Counted against the community's storage.
 */
export async function storeMeetingAttachment(orgId: string, userId: string, part: UploadPart | undefined) {
  const isPdf = !!part?.data?.length && uploadKindOf(part.data) === "pdf";
  let stored: Buffer = part?.data ?? Buffer.alloc(0);
  const file = await storeRecordUpload(orgId, userId, part, {
    record: "meeting",
    accept: ["pdf", "jpeg", "png", "webp"],
    maxBytes: isPdf ? MAX_MEETING_PDF_BYTES : MAX_MEETING_IMAGE_BYTES,
    missing: "Attach a file.",
    wrongKind: "An attachment has to be a PDF, JPEG, PNG or WebP.",
    tooBig: isPdf
      ? "That PDF is over 4 MB. Save a smaller copy and try again."
      : "That image is over 4 MB. Save a smaller copy and try again.",
    fallbackName: "attachment",
    prepare: isPdf
      ? undefined
      : async (bytes, type, filename) => {
          const optimized = await optimizeImageBuffer(bytes, type, filename);
          stored = optimized.bytes;
          return { bytes: optimized.bytes, filename: optimized.filename };
        },
  });
  await addOrgStorageUsage(orgId, stored.length);
  return { ...file, bytes: stored.length };
}

/**
 * Delete meeting files no meeting names any more, and give their bytes back to
 * the community's storage counter. Only a file marked `record-meeting` is
 * deleted: a library document or another record's file that was attached is
 * only detached. Best-effort: a marked file no meeting names is served to no
 * one, so a failed delete leaves an orphan, not a leak.
 */
export async function removeMeetingFiles(orgId: string, fileIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(fileIds.filter(Boolean))];
  if (!ids.length) return [];
  const directus = getTypedDirectus();
  try {
    const [files, links, meetings] = await Promise.all([
      directus.request(readFiles({ filter: { id: { _in: ids } }, fields: ["id", "description", "filesize"], limit: -1 } as never)) as Promise<any>,
      directus.request(readItems("hoa_meetings_files" as never, { filter: { directus_files_id: { _in: ids } }, fields: ["directus_files_id"], limit: -1 } as never)) as Promise<any>,
      directus.request(
        readItems("hoa_meetings" as never, {
          filter: { _or: [{ notice_file: { _in: ids } }, { recording_file: { _in: ids } }] },
          fields: ["notice_file", "recording_file"],
          limit: -1,
        } as never)
      ) as Promise<any>,
    ]);
    const named = new Set<string>([
      ...((links ?? []) as any[]).map((l) => String(l?.directus_files_id?.id ?? l?.directus_files_id)),
      ...((meetings ?? []) as any[]).flatMap((m) => [m?.notice_file, m?.recording_file].map((v) => String(v?.id ?? v))),
    ]);
    const gone = ((files ?? []) as any[]).filter((f) => f?.description === MEETING_FILE_MARK && !named.has(String(f.id)));
    if (!gone.length) return [];
    await directus.request(deleteFiles(gone.map((f) => String(f.id))));
    const freed = gone.reduce((n, f) => n + (Number(f.filesize) || 0), 0);
    if (freed) await addOrgStorageUsage(orgId, -freed);
    return gone.map((f) => String(f.id));
  } catch (e: any) {
    console.error("[meetings] files not deleted:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    return [];
  }
}
