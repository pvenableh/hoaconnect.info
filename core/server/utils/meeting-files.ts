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
import { readFiles, updateFiles } from "@directus/sdk";
import { planMeetingFileMarks, MEETING_FILE_MARK, type MeetingFileMarkPlan } from "#core/shared/meetings/files";
import { DIRECT_OWNERS, JUNCTION_OWNERS } from "./file-owner";
import type { BatchSpec } from "./directus-graphql";

const MEETING_TABLES = new Set(["hoa_meetings", "hoa_meetings_files"]);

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
