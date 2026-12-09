/**
 * 1033 Lenox migration, phase 2: governance
 * (docs/plan-1033-legacy-migration.md › Phases › 2).
 *
 * Board terms, meeting attendance, meeting files and presentations, all on
 * create-or-fill terms (scripts/lib/migrate-1033.ts). Nothing is overwritten or
 * deleted, and a second run creates nothing.
 *
 *   board terms   matched on member + term start + title. A legacy `archived`
 *                 term is past: `published` (an `archived` one would drop out of
 *                 the board history), end reason `term_ended`, holder name
 *                 frozen as the app's own "End term" does.
 *   attendees     matched on meeting + member. `board_term` and
 *                 `is_board_member` from the term covering the meeting date.
 *   meeting files `meetings_files` + `agenda_file` + `minutes_file`, in
 *                 Records › Meetings, marked `record-meeting` as the app's own
 *                 attachments are. A file the legacy announcements also attach
 *                 goes to the library's Meetings folders unmarked (the app
 *                 leaves a shared file unmarked, core/shared/meetings/files.ts).
 *   presentations matched on title; slides on presentation + file, in
 *                 Records › Presentations, marked `record-presentation-slide`.
 *
 * `--board-only` runs just the board-term step, create-only (a matched term is
 * left as it is) and only for legacy terms created after the 2026-12-05 import
 * (the board seated 2026-12-08). Logs to logs/1033-migration-drift-board-<date>.md.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/phase2-governance.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/phase2-governance.ts
 */
import { RECORD_FILE_MARKS } from "../../core/shared/records/files";
import {
  DRY,
  SOURCE_URL,
  TARGET_URL,
  appendLog,
  clean,
  copyFile,
  createOrFill,
  getOrg,
  isEmpty,
  loadMemberMap,
  normName,
  sameLegacyTime,
  orgFolder,
  printTallies,
  readSource,
  readTarget,
  src,
  tally,
  tallyLines,
  tgt,
  type TargetOrg,
} from "../lib/migrate-1033";

const notes: string[] = [];
const BOARD_ONLY = process.argv.includes("--board-only");
/** Legacy terms created after this day were not in the 2026-12-05 import. */
const IMPORTED_THROUGH = "2026-12-05";
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
const today = new Date().toISOString().slice(0, 10);

// ── Board terms ─────────────────────────────────────────────────────────────
const TITLES: Record<string, string> = {
  president: "president",
  "vice president": "vice_president",
  secretary: "secretary",
  treasurer: "treasurer",
  "board member": "director",
  director: "director",
};

interface Term {
  id: string;
  hoa_member: string;
  title: string;
  term_start: string | null;
  term_end: string | null;
  status: string;
}

/** Every term of the org after this step (on --dry, with stand-in ids for new ones). */
async function migrateBoard(org: TargetOrg, memberMap: Map<number, string>): Promise<Term[]> {
  const rows = await readSource("board_member", "id,person,title,start,finish,bio,experience,icon,status,date_created");
  const existing = await readTarget(
    "hoa_board_members",
    { hoa_member: { organization: { _eq: org.id } } },
    "id,hoa_member,title,term_start,term_end,status,icon,message,end_reason,holder_name"
  );
  const members = await readTarget("hoa_members", { organization: { _eq: org.id } }, "id,first_name,last_name");
  const personName = new Map(
    members.map((m) => [m.id, [m.first_name, m.last_name].filter(Boolean).join(" ").replace(/\s+/g, " ").trim()])
  );

  const all: Term[] = [...existing] as Term[];
  const claimed = new Set<string>();
  for (const r of rows.sort((a, b) => String(a.start).localeCompare(String(b.start)) || a.id - b.id)) {
    if (BOARD_ONLY && !(day(r.date_created) && day(r.date_created)! > IMPORTED_THROUGH)) continue;
    const member = memberMap.get(r.person);
    const title = TITLES[String(r.title ?? "").trim().toLowerCase()];
    if (!member || !title) {
      tally("board terms", "skipped");
      notes.push(`board term #${r.id} LEFT BEHIND: ${!member ? `person ${r.person} has no member` : `unknown title "${r.title}"`}`);
      continue;
    }
    const past = r.status === "archived";
    const start = day(r.start);
    const end = day(r.finish);
    if (past && (!end || end > today)) notes.push(`board term #${r.id}: archived at source but ends ${end ?? "never"}`);
    const bio = clean(r.bio);
    const experience = clean(r.experience);
    const message = [bio, experience && experience !== bio ? experience : null].filter(Boolean).join("\n\n") || null;
    const match =
      existing.find((e) => !claimed.has(e.id) && e.hoa_member === member && e.title === title && day(e.term_start) === start) ?? null;
    if (match) claimed.add(match.id);
    if (match && BOARD_ONLY) {
      tally("board terms", "skipped");
      continue;
    }
    const data = {
      hoa_member: member,
      title,
      term_start: start,
      term_end: end,
      status: "published",
      end_reason: past ? "term_ended" : null,
      holder_name: past ? (personName.get(member) ?? null) : null,
      icon: clean(r.icon),
      message,
    };
    const res = await createOrFill("hoa_board_members", data, "board terms", {
      existing: match,
      createOnly: ["status", "term_end", "end_reason", "holder_name"],
    });
    if (!match) all.push({ id: res.id, hoa_member: member, title, term_start: start, term_end: end, status: "published" });
  }

  // Seats held twice today: a legacy current term beside one entered in the app.
  const current = all.filter((t) => t.status === "published" && (!t.term_start || day(t.term_start)! <= today) && (!t.term_end || day(t.term_end)! >= today));
  const label = (t: Term) => `${personName.get(t.hoa_member)} (${t.title}, from ${day(t.term_start)})`;
  notes.push(`current terms after this run (${current.length}): ${current.map(label).join("; ")}`);
  const native = new Set(existing.map((e) => e.id));
  for (const e of existing) {
    const clash = all.filter(
      (t) =>
        !native.has(t.id) &&
        t.title === e.title &&
        t.title !== "director" &&
        day(t.term_start)! <= (day(e.term_end) ?? "9999") &&
        (day(t.term_end) ?? "9999") >= day(e.term_start)!
    );
    for (const t of clash) notes.push(`office overlap: app term ${label(e as Term)} and legacy term ${label(t)}; both kept`);
  }
  return all;
}

// ── Meeting map ─────────────────────────────────────────────────────────────
interface Meeting {
  legacy: any;
  id: string;
  date: string;
}

/** legacy meeting id → target meeting, matched as the August import wrote them: title + date and time. */
async function loadMeetings(org: TargetOrg): Promise<Map<number, Meeting>> {
  const rows = await readSource("meetings", "id,title,date,time,agenda_file,minutes_file");
  const existing = await readTarget("hoa_meetings", { organization: { _eq: org.id } }, "id,title,meeting_date");
  const map = new Map<number, Meeting>();
  const claimed = new Set<string>();
  for (const m of rows) {
    const title = clean(m.title) || "Board Meeting";
    const when = m.date ? `${m.date}T${m.time || "00:00:00"}` : null;
    const match = existing.find((e) => !claimed.has(e.id) && e.title === title && sameLegacyTime(e.meeting_date, when));
    if (!match) {
      notes.push(`meeting #${m.id} (${m.date}) has no match in HOA Connect; its attendees and files are left behind`);
      continue;
    }
    claimed.add(match.id);
    map.set(m.id, { legacy: m, id: match.id, date: day(m.date)! });
  }
  notes.push(`meetings matched ${map.size} of ${rows.length}`);
  return map;
}

// ── Attendees ───────────────────────────────────────────────────────────────
async function migrateAttendees(org: TargetOrg, meetings: Map<number, Meeting>, memberMap: Map<number, string>, terms: Term[]) {
  const rows = await readSource("meetings_people", "id,meetings_id,people_id");
  const existing = await readTarget(
    "hoa_meeting_attendees",
    { meeting: { organization: { _eq: org.id } } },
    "id,meeting,hoa_member,board_term,is_board_member,attendance"
  );
  const have = new Map(existing.map((a) => [`${a.meeting}|${a.hoa_member}`, a]));
  const seen = new Set<string>();
  let onBoard = 0;
  const orphans: number[] = [];
  for (const r of rows.sort((a, b) => a.id - b.id)) {
    if (!r.meetings_id || !r.people_id) {
      orphans.push(r.id);
      tally("attendees", "skipped");
      continue;
    }
    const meeting = meetings.get(r.meetings_id);
    const member = memberMap.get(r.people_id);
    if (!meeting || !member) {
      notes.push(`attendee #${r.id} LEFT BEHIND: ${!meeting ? `meeting ${r.meetings_id}` : `person ${r.people_id}`} unmapped`);
      tally("attendees", "skipped");
      continue;
    }
    const key = `${meeting.id}|${member}`;
    if (seen.has(key)) {
      notes.push(`attendee #${r.id}: same member twice on one meeting; one row`);
      tally("attendees", "skipped");
      continue;
    }
    seen.add(key);
    const term = terms.find(
      (t) =>
        t.hoa_member === member &&
        t.status === "published" &&
        !!t.term_start &&
        day(t.term_start)! <= meeting.date &&
        (!t.term_end || day(t.term_end)! >= meeting.date)
    );
    if (term) onBoard++;
    await createOrFill(
      "hoa_meeting_attendees",
      { meeting: meeting.id, hoa_member: member, attendance: "present", board_term: term?.id ?? null, is_board_member: !!term },
      "attendees",
      { existing: have.get(key) ?? null, createOnly: ["attendance", "is_board_member"] }
    );
  }
  notes.push(
    `attendees: ${rows.length} legacy rows = ${seen.size} usable + ${orphans.length} with no meeting (legacy ids ${orphans.join(", ")}); ${onBoard} held a board term on the meeting date`
  );
}

// ── Files ───────────────────────────────────────────────────────────────────
/** copyFile, tolerating another phase uploading the same legacy file at the same moment. */
async function copyShared(fileId: string, folder: string, bucket: string): Promise<string | null> {
  try {
    return await copyFile(fileId, folder, bucket);
  } catch (e) {
    await new Promise((r) => setTimeout(r, 5000));
    const there = await tgt(`/files/${fileId}?fields=id`).catch(() => null);
    if (!there) throw e;
    tally(bucket, "skipped");
    return fileId;
  }
}

/** Mark record files that have no description yet; an existing description is never replaced. */
async function markRecordFiles(ids: string[], mark: string, bucket: string) {
  if (!ids.length) return;
  const found: any[] =
    (await tgt(`/files?limit=-1&fields=id,description&filter=${encodeURIComponent(JSON.stringify({ id: { _in: ids } }))}`))?.data ?? [];
  const byId = new Map(found.map((f) => [f.id, f]));
  for (const id of ids) {
    const f = byId.get(id);
    if (f && !isEmpty(f.description)) {
      tally(bucket, "skipped");
      if (f.description !== mark) notes.push(`file ${id} already described "${f.description}"; not marked ${mark}`);
      continue;
    }
    if (!DRY) await tgt(`/files/${id}`, { method: "PATCH", body: JSON.stringify({ description: mark }) });
    tally(bucket, "filled");
  }
}

async function migrateMeetingFiles(org: TargetOrg, meetings: Map<number, Meeting>) {
  const junction = await readSource("meetings_files", "id,meetings_id,directus_files_id,sort");
  const announced = new Set((await readSource("announcements_files", "directus_files_id")).map((r) => r.directus_files_id));
  const existing = await readTarget(
    "hoa_meetings_files",
    { hoa_meetings_id: { organization: { _eq: org.id } } },
    "id,hoa_meetings_id,directus_files_id"
  );
  const have = new Map(existing.map((r) => [`${r.hoa_meetings_id}|${r.directus_files_id}`, r]));

  const wanted = new Map<number, Map<string, "agenda" | "minutes" | "file">>();
  const want = (meeting: number, file: string, kind: "agenda" | "minutes" | "file") => {
    const m = wanted.get(meeting) ?? new Map();
    if (!m.has(file) || kind !== "file") m.set(file, kind);
    wanted.set(meeting, m);
  };
  const orphans: number[] = [];
  for (const r of junction.sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99) || a.id - b.id)) {
    if (!r.meetings_id || !r.directus_files_id) orphans.push(r.id);
    else want(r.meetings_id, r.directus_files_id, "file");
  }
  for (const [id, m] of meetings) {
    if (m.legacy.agenda_file) want(id, m.legacy.agenda_file, "agenda");
    if (m.legacy.minutes_file) want(id, m.legacy.minutes_file, "minutes");
  }

  const recordFolder = await orgFolder(org, "Records", "Meetings");
  const toMark: string[] = [];
  const perMeeting: string[] = [];
  let links = 0;
  for (const [legacyId, files] of [...wanted].sort((a, b) => a[0] - b[0])) {
    const meeting = meetings.get(legacyId);
    if (!meeting) {
      notes.push(`meeting files of legacy meeting ${legacyId} LEFT BEHIND: unmapped (${files.size})`);
      continue;
    }
    let linked = 0;
    for (const [fileId, kind] of files) {
      const shared = announced.has(fileId);
      let folder = recordFolder;
      if (shared) {
        const title = (await src(`/files/${fileId}?fields=title`))?.data?.title ?? "";
        folder = await orgFolder(org, "Meetings", kind === "minutes" || /minutes/i.test(title) ? "Minutes" : "Agendas");
        notes.push(`meeting ${meeting.date}: "${title}" is also an announcement attachment; copied unmarked to the library's Meetings folder`);
      }
      const copied = await copyShared(fileId, folder, "meeting files");
      if (!copied) {
        notes.push(`meeting ${meeting.date}: legacy file ${fileId} missing at source`);
        continue;
      }
      if (!shared) toMark.push(copied);
      await createOrFill(
        "hoa_meetings_files",
        { hoa_meetings_id: meeting.id, directus_files_id: copied },
        "meeting links",
        { existing: have.get(`${meeting.id}|${copied}`) ?? null }
      );
      linked++;
    }
    links += linked;
    perMeeting.push(`${meeting.date}: legacy ${files.size}, linked ${linked}`);
  }
  await markRecordFiles([...new Set(toMark)], RECORD_FILE_MARKS.meeting, "meeting marks");
  notes.push(
    `meeting files: ${junction.length} legacy junction rows (${orphans.length} empty: ${orphans.join(", ") || "none"}), ${links} links for ${perMeeting.length} meetings; target had ${existing.length} before`
  );
  notes.push(`files per meeting: ${perMeeting.join("; ")}`);
}

// ── Presentations ───────────────────────────────────────────────────────────
async function migratePresentations(org: TargetOrg) {
  const decks = await readSource("presentations", "id,title,description,status");
  const junction = await readSource("presentations_files", "id,presentations_id,directus_files_id,sort");
  const meetingLinks = await readSource("meetings_presentations", "id");
  if (meetingLinks.length) notes.push(`meetings_presentations has ${meetingLinks.length} rows: NOT linked by this script`);

  const ids = junction.map((r) => r.directus_files_id).filter(Boolean);
  const meta: any[] =
    (await src(`/files?limit=-1&fields=id,filename_download,width,height,type,filesize&filter=${encodeURIComponent(JSON.stringify({ id: { _in: ids } }))}`))
      ?.data ?? [];
  const files = new Map(meta.map((f) => [f.id, f]));

  const existing = await readTarget("hoa_presentations", { organization: { _eq: org.id } }, "id,organization,title,description,status");
  const slides = await readTarget("hoa_presentation_slides", { organization: { _eq: org.id } }, "id,organization,presentation,sort,kind,file,width,height");
  const folder = await orgFolder(org, "Records", "Presentations");
  const toMark: string[] = [];

  for (const d of decks.sort((a, b) => a.id - b.id)) {
    const title = clean(d.title) ?? `Presentation ${d.id}`;
    const match = existing.find((e) => normName(e.title, "") === normName(title, "")) ?? null;
    const deck = await createOrFill(
      "hoa_presentations",
      { organization: org.id, title, description: clean(d.description), status: d.status === "published" ? "published" : "draft" },
      "presentations",
      { existing: match, createOnly: ["status"] }
    );

    // Legacy order: the junction's sort where set, else the exported filename (….001, ….002).
    const own = junction
      .filter((r) => r.presentations_id === d.id && r.directus_files_id)
      .sort(
        (a, b) =>
          (a.sort ?? 9999) - (b.sort ?? 9999) ||
          String(files.get(a.directus_files_id)?.filename_download).localeCompare(
            String(files.get(b.directus_files_id)?.filename_download),
            "en",
            { numeric: true }
          )
      );
    let n = 0;
    for (const r of own) {
      const f = files.get(r.directus_files_id);
      const copied = await copyShared(r.directus_files_id, folder, "slide files");
      if (!copied) {
        notes.push(`presentation "${title}": legacy file ${r.directus_files_id} missing at source`);
        continue;
      }
      n++;
      toMark.push(copied);
      if (!f?.width || !f?.height) notes.push(`slide ${n} of "${title}": no width/height at source`);
      if (Number(f?.filesize) > 4 * 1024 * 1024) notes.push(`slide ${n} of "${title}": over the app's 4 MB slide limit, copied as is`);
      await createOrFill(
        "hoa_presentation_slides",
        {
          organization: org.id,
          presentation: deck.id,
          sort: n,
          kind: "image",
          file: copied,
          width: f?.width ?? null,
          height: f?.height ?? null,
        },
        "slides",
        { existing: slides.find((s) => s.presentation === deck.id && s.file === copied) ?? null }
      );
    }
    notes.push(`presentation "${title}": ${n} slides`);
  }
  await markRecordFiles([...new Set(toMark)], RECORD_FILE_MARKS.slide, "slide marks");
  const orphans = junction.filter((r) => !r.presentations_id || !r.directus_files_id).map((r) => r.id);
  notes.push(`presentations_files: ${junction.length} legacy rows, ${orphans.length} empty (no presentation and no file: ${orphans.join(", ") || "none"})`);
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\n🏛  1033 Lenox phase 2 (governance)${DRY ? "  (DRY RUN — no writes)" : ""}`);
  console.log(`   source: ${SOURCE_URL}\n   target: ${TARGET_URL}`);
  const org = await getOrg();
  console.log(`   org:    ${org.slug} (${org.id})`);

  const memberMap = await loadMemberMap(org.id);
  const terms = await migrateBoard(org, memberMap);
  if (BOARD_ONLY) {
    printTallies();
    for (const n of notes) console.log(`   - ${n}`);
    if (!DRY) {
      const file = appendLog(
        `drift-board-${new Date().toISOString().slice(0, 10)}`,
        [`\n## Board drift run, ${new Date().toISOString()}`, "", "```", ...tallyLines(), "```", "", ...notes.map((n) => `- ${n}`), ""].join("\n")
      );
      console.log(`\n   log appended to ${file}`);
    }
    console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n✅ Board terms written.");
    return;
  }
  const meetings = await loadMeetings(org);
  await migrateAttendees(org, meetings, memberMap, terms);
  await migrateMeetingFiles(org, meetings);
  await migratePresentations(org);

  printTallies();
  console.log("");
  for (const n of notes) console.log(`   - ${n}`);

  if (!DRY) {
    const file = appendLog(
      "phase2",
      [`\n## Phase 2 run, ${new Date().toISOString()}`, "", "```", ...tallyLines(), "```", "", ...notes.map((n) => `- ${n}`), ""].join("\n")
    );
    console.log(`\n   log appended to ${file}`);
  }
  console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n✅ Phase 2 written.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
