/**
 * Mark the files already attached to meetings `record-meeting`, so a meeting's
 * image follows the meeting's audience like its PDFs do (the public file rule
 * leaves a marked file out; the asset proxy asks `mayOpenMeetingFile`).
 * New attachments are marked where the app sets them
 * (core/server/utils/meeting-files.ts); this catches the ones from before, and
 * any set in the Directus admin app.
 *
 *   pnpm mark:meeting-files --dry-run   # what it would do, changes nothing
 *   pnpm mark:meeting-files             # mark them
 *
 * Idempotent: a file already marked is counted and left. Which files are left
 * alone, and why, is core/shared/meetings/files.ts: another mark (listed), or
 * also named by something other than a meeting, such as a library document, an
 * email or a project (listed, not marked).
 */
import { planMeetingFileMarks, meetingFileIds, MEETING_FILE_MARK } from "../core/shared/meetings/files";
import { DIRECT_OWNERS, JUNCTION_OWNERS } from "../core/server/utils/file-owner";

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const headers = { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };

async function get(path: string, query: Record<string, unknown>): Promise<any[]> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) qs.set(k, typeof v === "string" ? v : JSON.stringify(v));
  const res = await fetch(`${DIRECTUS_URL}${path}?${qs}`, { headers });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { data?: any[] }).data ?? [];
}

const MEETING_TABLES = new Set(["hoa_meetings", "hoa_meetings_files", "hoa_meeting_papers"]);

async function main() {
  const [meetings, links] = await Promise.all([
    get("/items/hoa_meetings", {
      filter: { _or: [{ notice_file: { _nnull: true } }, { recording_file: { _nnull: true } }] },
      fields: "id,notice_file,recording_file",
      limit: "-1",
    }),
    get("/items/hoa_meetings_files", { filter: { directus_files_id: { _nnull: true } }, fields: "id,directus_files_id", limit: "-1" }),
  ]);
  const ids = meetingFileIds(meetings, links);
  console.log(`Meetings with a notice or recording: ${meetings.length}; attachment links: ${links.length}; files: ${ids.length}`);
  if (!ids.length) {
    console.log("Nothing to mark.");
    return;
  }

  const shared = new Map<string, string[]>();
  const add = (id: unknown, collection: string) => {
    const v = typeof id === "string" ? id : (id as { id?: string } | null)?.id;
    if (v) shared.set(v, [...(shared.get(v) ?? []), collection]);
  };
  const [files] = await Promise.all([
    get("/files", { filter: { id: { _in: ids } }, fields: "id,type,description,filename_download", limit: "-1" }),
    ...DIRECT_OWNERS.filter((o) => !MEETING_TABLES.has(o.collection)).map((o) =>
      get(`/items/${o.collection}`, { filter: { [o.field]: { _in: ids } }, fields: o.field, limit: "-1" })
        .then((rows) => rows.forEach((r) => add(r?.[o.field], o.collection)))
        .catch(() => undefined)
    ),
    ...JUNCTION_OWNERS.filter((o) => !MEETING_TABLES.has(o.collection)).map((o) =>
      get(`/items/${o.collection}`, { filter: { directus_files_id: { _in: ids } }, fields: "directus_files_id", limit: "-1" })
        .then((rows) => rows.forEach((r) => add(r?.directus_files_id, o.collection)))
        .catch(() => undefined)
    ),
  ]);

  const plan = planMeetingFileMarks(files as any[], shared);
  const name = new Map((files as any[]).map((f) => [f.id, `${f.filename_download ?? "?"} (${f.type ?? "?"})`]));
  const missing = ids.filter((id) => !name.has(id));

  console.log(`To mark ${MEETING_FILE_MARK}: ${plan.mark.length}`);
  for (const id of plan.mark) console.log(`  ${id}  ${name.get(id)}`);
  console.log(`Already marked: ${plan.marked.length}`);
  console.log(`Another mark, left alone: ${plan.otherMark.length}`);
  for (const f of plan.otherMark) console.log(`  ${f.id}  ${name.get(f.id)}  "${f.description}"`);
  console.log(`Shared with something else, not marked: ${plan.shared.length}`);
  for (const f of plan.shared) console.log(`  ${f.id}  ${name.get(f.id)}  also in ${f.with.join(", ")}`);
  if (plan.replacesDescription.length) {
    console.log(`Description the mark replaces: ${plan.replacesDescription.length}`);
    for (const f of plan.replacesDescription) console.log(`  ${f.id}  "${f.description}"`);
  }
  if (missing.length) console.log(`Named by a meeting but no such file: ${missing.length}\n  ${missing.join("\n  ")}`);

  if (DRY || !plan.mark.length) {
    console.log(DRY ? "Dry run: nothing changed." : "Nothing to mark.");
    return;
  }
  const res = await fetch(`${DIRECTUS_URL}/files`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ keys: plan.mark, data: { description: MEETING_FILE_MARK } }),
  });
  if (!res.ok) throw new Error(`mark: ${res.status} ${await res.text()}`);
  console.log(`✅ Marked ${plan.mark.length} file(s).`);
}

main().catch((e) => {
  console.error("❌", e?.message ?? e);
  process.exit(1);
});
