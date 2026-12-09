/**
 * 1033 Lenox migration, phase 7: the items still open after phase 6
 * (docs/plan-1033-legacy-migration.md › Built), approved 2026-12-05.
 *
 *   email times      the August import's `sent_at` is Miami wall time stored as
 *                    UTC. Converted, only while a row still holds that value.
 *   former residents unit links of `archived` members with no end date get one:
 *                    the day legacy marked that person archived (its revision
 *                    history), and the link is archived. Legacy has no move-out
 *                    field, so this is when the record changed, not a lease end.
 *   file marks       the lease PDF and the two meeting files no announcement
 *                    attaches any more; the meeting files also move to
 *                    Records › Meetings, with the others.
 *   activity         email events from before the August import that it dropped.
 *   vendor contact   `hoa_vendors.name` from the legacy vendor's contact person.
 *
 * Each step checks the current value first, so a second run changes nothing.
 * Old values are appended to logs/1033-migration-phase7.md.
 *
 * `--emails-only` runs just the activity step (create-only) and logs to
 * logs/1033-migration-drift-<date>.md; run it after phase 6's `--emails-only`.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/phase7-open-items.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/phase7-open-items.ts
 */
import { RECORD_FILE_MARKS } from "../../core/shared/records/files";
import { dateInputToTimestamp } from "../../core/shared/units/record-dates";
import {
  DRY,
  HttpError,
  appendLog,
  clean,
  getOrg,
  legacyToUtc,
  loadMemberMap,
  normTs,
  orgFolder,
  printTallies,
  readSource,
  readTarget,
  sameLegacyEmail,
  src,
  tally,
  tallyLines,
  tgt,
  type TargetOrg,
} from "../lib/migrate-1033";

const notes: string[] = [];
/** `--emails-only`: just the create-only activity step (the email drift run before cutover). */
const EMAILS_ONLY = process.argv.includes("--emails-only");

/** Retries while Directus answers "under pressure" (503): it refused the request, so nothing was written. */
async function write(method: "POST" | "PATCH", path: string, body: unknown): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await tgt(path, { method, body: JSON.stringify(body) });
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 503 || attempt === 6) throw e;
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
}

// ── Email times ─────────────────────────────────────────────────────────────
async function fixEmailTimes(org: TargetOrg) {
  const legacy = await readSource("announcements", "id,title,date_sent");
  const emails = await readTarget("hoa_emails", { organization: { _eq: org.id } }, "id,subject,sent_at");
  for (const e of emails) {
    const same = legacy.filter((a) => clean(a.title) === e.subject && a.date_sent);
    const naive = same.find((a) => normTs(e.sent_at) === normTs(a.date_sent));
    const converted = same.some((a) => normTs(e.sent_at) === normTs(legacyToUtc(a.date_sent)));
    if (!naive || converted) {
      tally("email times", "skipped");
      continue;
    }
    const utc = legacyToUtc(naive.date_sent);
    if (!DRY) await write("PATCH", `/items/hoa_emails/${e.id}`, { sent_at: utc });
    tally("email times", "filled");
    notes.push(`email ${e.id}: sent_at ${e.sent_at} → ${utc}`);
  }
}

// ── Former residents ────────────────────────────────────────────────────────
/** The day legacy last took a person from published to archived (a same-day undo does not count). */
function archivedDay(revisions: { status: string; day: string }[]): string | null {
  let since: string | null = null;
  let undone: { day: string; since: string | null } | null = null;
  for (const r of revisions) {
    if (r.status === "published") {
      undone = { day: r.day, since };
      since = null;
    } else if (r.status === "archived" && !since) {
      since = undone?.day === r.day && undone.since ? undone.since : r.day;
    }
  }
  return since;
}

async function endFormerResidents(org: TargetOrg) {
  const people = await readSource("people", "id,status");
  const statusOf = new Map(people.map((p) => [p.id, p.status]));
  const legacyFor = new Map([...(await loadMemberMap(org.id))].map(([person, member]) => [member, person]));
  const links = await readTarget(
    "hoa_member_units",
    { _and: [{ unit_id: { organization: { _eq: org.id } } }, { member_id: { status: { _eq: "archived" } } }] },
    "id,member_id,unit_id.unit_number,end_date,status"
  );
  const filter = encodeURIComponent(JSON.stringify({ collection: { _eq: "people" } }));
  const revisions: any[] = (await src(`/revisions?filter=${filter}&fields=item,delta,activity.timestamp&sort=id&limit=-1`))?.data ?? [];

  for (const l of links) {
    if (l.end_date) {
      tally("former residents", "skipped");
      continue;
    }
    const person = legacyFor.get(l.member_id);
    const day =
      person && statusOf.get(person) === "archived"
        ? archivedDay(
            revisions
              .filter((r) => String(r.item) === String(person) && r.delta?.status && r.activity?.timestamp)
              .map((r) => ({ status: r.delta.status, day: r.activity.timestamp.slice(0, 10) }))
          )
        : null;
    if (!day) {
      tally("former residents", "skipped");
      notes.push(`unit link ${l.id} (unit ${l.unit_id?.unit_number}): no archived date in legacy; left open`);
      continue;
    }
    const end_date = dateInputToTimestamp(day);
    if (!DRY) await write("PATCH", `/items/hoa_member_units/${l.id}`, { end_date, status: "archived" });
    tally("former residents", "filled");
    notes.push(`unit link ${l.id} (unit ${l.unit_id?.unit_number}, member ${l.member_id}): end_date null → ${end_date}, status ${l.status} → archived`);
  }
}

// ── File marks ──────────────────────────────────────────────────────────────
async function markFiles(org: TargetOrg) {
  const files: [string, string, boolean][] = [
    ["79f78c34-47e2-42e3-b13d-a0f93eea4ca7", RECORD_FILE_MARKS.lease, false],
    ["25c6e5c6-99f8-4971-ac48-26f1c9280162", RECORD_FILE_MARKS.meeting, true],
    ["01be4e8c-f698-47ce-aa97-118aad9fe049", RECORD_FILE_MARKS.meeting, true],
  ];
  const recordFolder = await orgFolder(org, "Records", "Meetings");
  for (const [id, mark, move] of files) {
    const f = (await tgt(`/files/${id}?fields=id,description,folder`))?.data;
    if (clean(f.description)) {
      tally("file marks", "skipped");
      if (f.description !== mark) notes.push(`file ${id} already described "${f.description}"; not marked ${mark}`);
      continue;
    }
    // A mark makes the file private: refuse one an email attaches.
    const attached = await readTarget("hoa_emails_files", { directus_files_id: { _eq: id } }, "id");
    if (attached.length) {
      tally("file marks", "skipped");
      notes.push(`file ${id} is an email attachment; left unmarked`);
      continue;
    }
    if (!DRY) await write("PATCH", `/files/${id}`, { description: mark, ...(move ? { folder: recordFolder } : {}) });
    tally("file marks", "filled");
    notes.push(`file ${id}: description → ${mark}${move ? `, folder ${f.folder} → ${recordFolder}` : ""}`);
  }
}

// ── Email activity ──────────────────────────────────────────────────────────
async function importActivity(org: TargetOrg) {
  const events = await readSource("email_activity", "id,event,email,sg_message_id,clicked_url,announcement,date_created");
  const key = (e: any, ts: unknown) => `${e.sg_message_id?.trim()}|${e.event}|${e.email?.trim()}|${ts}`;
  const seen = new Set(
    (await readTarget("hoa_email_activity", { organization: { _eq: org.id } }, "sg_message_id,event,email,event_timestamp")).map((e) =>
      key(e, Number(e.event_timestamp))
    )
  );
  const announcements = await readSource("announcements", "id,title,date_sent");
  const emails = await readTarget("hoa_emails", { organization: { _eq: org.id } }, "id,subject,sent_at");
  const emailFor = new Map<number, string>();
  for (const a of announcements) {
    const match = emails.find((e) => sameLegacyEmail(e, a));
    if (match) emailFor.set(a.id, match.id);
  }
  const memberByEmail = new Map<string, string>();
  for (const m of await readTarget("hoa_members", { organization: { _eq: org.id } }, "id,email"))
    if (m.email) memberByEmail.set(String(m.email).toLowerCase(), m.id);

  const missing: Record<string, unknown>[] = [];
  for (const r of events) {
    const ts = Math.floor(new Date(r.date_created).getTime() / 1000);
    if (seen.has(key(r, ts))) {
      tally("activity", "skipped");
      continue;
    }
    seen.add(key(r, ts));
    missing.push({
      organization: org.id,
      event: r.event,
      email: clean(r.email),
      sg_message_id: clean(r.sg_message_id),
      clicked_url: clean(r.clicked_url),
      event_timestamp: ts,
      email_record: r.announcement ? (emailFor.get(r.announcement) ?? null) : null,
      member: r.email ? (memberByEmail.get(String(r.email).toLowerCase()) ?? null) : null,
    });
  }
  for (let i = 0; !DRY && i < missing.length; i += 50) await write("POST", `/items/hoa_email_activity`, missing.slice(i, i + 50));
  tally("activity", "created", missing.length);
  if (missing.length) {
    const days = missing.map((m) => new Date(Number(m.event_timestamp) * 1000).toISOString().slice(0, 10)).sort();
    notes.push(`activity: ${missing.length} events missing, ${days[0]} to ${days[days.length - 1]}`);
  }
}

// ── Vendor contact ──────────────────────────────────────────────────────────
async function fillVendorContacts(org: TargetOrg) {
  const vendors = await readSource("vendors", "id,title");
  const links = await readSource("vendors_people", "id,vendors_id,people_id.first_name,people_id.last_name");
  const rows = await readTarget("hoa_vendors", { organization: { _eq: org.id } }, "id,company,name");
  for (const v of vendors) {
    const row = rows.find((r) => r.company === clean(v.title));
    const people = links.filter((l) => l.vendors_id === v.id && l.people_id);
    if (!row || people.length !== 1) continue;
    const name = [clean(people[0].people_id.first_name), clean(people[0].people_id.last_name)].filter(Boolean).join(" ");
    if (clean(row.name) || !name) {
      tally("vendor contacts", "skipped");
      continue;
    }
    if (!DRY) await write("PATCH", `/items/hoa_vendors/${row.id}`, { name });
    tally("vendor contacts", "filled");
    notes.push(`vendor ${row.company}: name empty → ${name}`);
  }
}

async function main() {
  console.log(`\n🔧 1033 Lenox phase 7 (open items)${DRY ? "  (DRY RUN — no writes)" : ""}`);
  const org = await getOrg();

  if (!EMAILS_ONLY) {
    await fixEmailTimes(org);
    await endFormerResidents(org);
    await markFiles(org);
  }
  await importActivity(org);
  if (!EMAILS_ONLY) await fillVendorContacts(org);

  printTallies();
  console.log("");
  // The email times are 100+ identical lines: the log keeps them all.
  for (const n of notes.filter((n) => !n.startsWith("email "))) console.log(`   - ${n}`);
  for (const n of notes.filter((n) => n.startsWith("email ")).slice(0, 3)) console.log(`   - ${n}`);

  if (!DRY) {
    const file = appendLog(
      EMAILS_ONLY ? `drift-${new Date().toISOString().slice(0, 10)}` : "phase7",
      [`\n## Phase 7 run, ${new Date().toISOString()}`, "", "```", ...tallyLines(), "```", "", ...notes.map((n) => `- ${n}`), ""].join("\n")
    );
    console.log(`\n   log appended to ${file}`);
  }
  console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n✅ Phase 7 written.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
