/**
 * The fields behind "missing papers" on past meetings
 * (core/shared/meetings/missing-papers.ts). The command is
 * scripts/add-meeting-paper-fields.ts; this is the work, taking the Directus
 * client as an argument so tests run it against a fake one.
 *
 *   hoa_meetings_files.kind            agenda | minutes | other, null: read from the file's name
 *   hoa_meetings.agenda_unavailable    the agenda will not turn up
 *   hoa_meetings.minutes_unavailable   the minutes will not turn up
 *
 * Adds fields only: no row and no permission is written. Idempotent; a dry run
 * makes GET requests only. Nothing is written if a field is there as another type.
 */
export type MeetingPaperFieldsApi = (path: string, init?: { method?: "GET" | "POST"; body?: unknown }) => Promise<any>;

const unavailable = (field: string, note: string) => ({
  field,
  type: "boolean",
  schema: { is_nullable: true, default_value: false },
  meta: { interface: "boolean", special: ["cast-boolean"], width: "half", note },
});

export const MEETING_PAPER_FIELDS = [
  {
    collection: "hoa_meetings_files",
    spec: {
      field: "kind",
      type: "string",
      schema: { is_nullable: true, default_value: null },
      meta: {
        interface: "select-dropdown",
        width: "half",
        note: "What the file is. Empty: read from its name.",
        options: { allowNone: true, choices: [{ text: "Agenda", value: "agenda" }, { text: "Minutes", value: "minutes" }, { text: "Other", value: "other" }] },
      },
    },
  },
  { collection: "hoa_meetings", spec: unavailable("agenda_unavailable", "The agenda will not turn up: stop asking for it.") },
  { collection: "hoa_meetings", spec: unavailable("minutes_unavailable", "The minutes will not turn up: stop asking for them.") },
] as const;

export async function runMeetingPaperFields({ api, apply, log = console.log }: { api: MeetingPaperFieldsApi; apply: boolean; log?: (line: string) => void }): Promise<string[]> {
  const current = new Map<string, any[]>();
  for (const c of new Set(MEETING_PAPER_FIELDS.map((f) => f.collection))) {
    const fields = await api(`/fields/${c}`);
    if (!Array.isArray(fields) || !fields.length) throw new Error(`Stopped, nothing written: ${c} could not be read`);
    current.set(c, fields);
  }
  const todo = MEETING_PAPER_FIELDS.filter(({ collection, spec }) => {
    const there = current.get(collection)!.find((f) => f.field === spec.field);
    if (there && there.type !== spec.type) throw new Error(`Stopped, nothing written: ${collection}.${spec.field} exists as "${there.type}", expected "${spec.type}"`);
    if (there) log(`   ⏭️  ${collection}.${spec.field} exists`);
    return !there;
  });
  const changes: string[] = [];
  for (const { collection, spec } of todo) {
    const what = `create ${collection}.${spec.field} (${spec.type}, nullable, default ${spec.schema.default_value})`;
    if (apply) await api(`/fields/${collection}`, { method: "POST", body: spec });
    log(apply ? `   ✅ ${what}` : `   🔎 would ${what}`);
    changes.push(what);
  }
  if (apply && changes.length) await api("/utils/cache/clear", { method: "POST" });
  return changes;
}
