/**
 * A project's files. RECORD files, as a meeting's attachments are
 * (meeting-files.ts): filed in the community's Records › Projects folder with
 * the `record-project` mark, uploaded with the app's token as the sender's,
 * never publicly readable (the public file rule leaves out every `record-`
 * file), and served only through the asset proxy, which asks
 * `mayOpenProjectFile`: whoever works on projects in that community (admins, a
 * manager or helper with Projects, team members). A bid or a contract is not a
 * resident's to read because the project itself is visible to residents.
 *
 * Until a project names it, a file is served to no one.
 */
import type { H3Event } from "h3";
import { deleteFiles, readFiles, readItems } from "@directus/sdk";
import { RECORD_FILE_MARKS } from "#core/shared/records/files";
import { MAX_PROJECT_FILE_BYTES } from "#core/shared/projects/files";
import { storeRecordUpload, uploadKindOf, type UploadPart } from "./private-uploads";
import { optimizeImageBuffer } from "./image-optimize";
import { getProjectAccess } from "./project-access";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

/** Store one file (a PDF, or a JPEG, PNG or WebP, capped and re-encoded), counted against the community's storage. */
export async function storeProjectFile(orgId: string, userId: string, part: UploadPart | undefined) {
  const isPdf = !!part?.data?.length && uploadKindOf(part.data) === "pdf";
  let stored: Buffer = part?.data ?? Buffer.alloc(0);
  const file = await storeRecordUpload(orgId, userId, part, {
    record: "project",
    accept: ["pdf", "jpeg", "png", "webp"],
    maxBytes: MAX_PROJECT_FILE_BYTES,
    missing: "Choose a file to add.",
    wrongKind: "A project file has to be a PDF, JPEG, PNG or WebP.",
    tooBig: "That file is over 4 MB. Save a smaller copy and try again.",
    fallbackName: "project-file",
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
 * Delete project files no project or milestone names any more, and give their
 * bytes back. Only a file marked `record-project` is deleted: anything else
 * that was attached is only detached. Best-effort: a marked file nothing names
 * is served to no one, so a failed delete leaves an orphan, not a leak.
 */
export async function removeProjectFiles(orgId: string, fileIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(fileIds.filter(Boolean))];
  if (!ids.length) return [];
  const directus = getTypedDirectus();
  const linksIn = (collection: string) =>
    directus.request(
      readItems(collection as never, { filter: { directus_files_id: { _in: ids } }, fields: ["directus_files_id"], limit: -1 } as never)
    ) as Promise<any>;
  try {
    const [files, onProjects, onEvents] = await Promise.all([
      directus.request(readFiles({ filter: { id: { _in: ids } }, fields: ["id", "description", "filesize"], limit: -1 } as never)) as Promise<any>,
      linksIn("hoa_projects_files"),
      linksIn("hoa_project_events_files"),
    ]);
    const named = new Set([...(onProjects ?? []), ...(onEvents ?? [])].map((l: any) => idOf(l?.directus_files_id)));
    const gone = ((files ?? []) as any[]).filter((f) => f?.description === RECORD_FILE_MARKS.project && !named.has(String(f.id)));
    if (!gone.length) return [];
    await directus.request(deleteFiles(gone.map((f) => String(f.id))));
    const freed = gone.reduce((n, f) => n + (Number(f.filesize) || 0), 0);
    if (freed) await addOrgStorageUsage(orgId, -freed);
    return gone.map((f) => String(f.id));
  } catch (e: any) {
    console.error("[projects] files not deleted:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    return [];
  }
}

/** True or false when a project names this file; null when none does. */
export async function mayOpenProjectFile(event: H3Event, fileId: string): Promise<boolean | null> {
  let rows: any[];
  try {
    rows = (await getTypedDirectus().request(
      readItems("hoa_projects_files" as never, {
        filter: { directus_files_id: { _eq: fileId } },
        fields: ["hoa_projects_id.organization"],
        limit: 20,
      } as never)
    )) as any[];
  } catch {
    return null;
  }
  const orgIds = [...new Set((rows ?? []).map((r) => idOf(r?.hoa_projects_id?.organization)).filter((v): v is string => !!v))];
  if (!orgIds.length) return null;
  for (const orgId of orgIds) {
    // Someone outside the community is refused by a throw.
    const access = await getProjectAccess(event, orgId).catch(() => null);
    if (access?.elevated) return true;
  }
  return false;
}
