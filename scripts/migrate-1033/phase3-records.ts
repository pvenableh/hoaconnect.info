/**
 * 1033 Lenox migration, phase 3: residency and records
 * (docs/plan-1033-legacy-migration.md › Phases › 3, as narrowed afterwards).
 *
 *   leases          the one legacy lease → hoa_leases, with its document in
 *                   Records › Leases. Tenant = the member for the legacy person,
 *                   unit = that person's legacy unit link, owner = the unit's
 *                   one owner-type member (none or several: left empty). A
 *                   lease that ran its term lands `expired`.
 *   announcements   announcements_files → hoa_emails_files, joined through the
 *   _files          announcement → email match of the August script (subject +
 *                   sent_at). A junction row with no announcement is an
 *                   attachment that was taken off at source (or whose
 *                   announcement was deleted): it is reported, never guessed at.
 *
 * NOT here: corporation_files (the same PDFs are already the sources of the
 * governing documents) and house rules (proposal only, logs/).
 *
 * Create-or-fill only, no deletes (scripts/lib/migrate-1033.ts).
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/phase3-records.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/phase3-records.ts
 */
import { dateInputToTimestamp } from "../../core/shared/units/record-dates";
import {
  DRY,
  SOURCE_URL,
  TARGET_URL,
  appendLog,
  clean,
  copyFile,
  createOrFill,
  getOrg,
  loadMemberMap,
  loadUnitMap,
  normTs,
  orgFolder,
  printTallies,
  readSource,
  readTarget,
  tally,
  tallyLines,
  tgt,
  type TargetOrg,
} from "../lib/migrate-1033";

const notes: string[] = [];

// ── Leases ──────────────────────────────────────────────────────────────────
async function migrateLeases(org: TargetOrg) {
  const rows = await readSource("leases", "id,person,status,start,finish,file");
  const junction = await readSource("units_people", "id,units_id,people_id");
  const unitMap = await loadUnitMap(org.id);
  const memberMap = await loadMemberMap(org.id);
  const existing = await readTarget(
    "hoa_leases",
    { organization: { _eq: org.id } },
    "id,organization,unit,tenant,owner,start_date,end_date,document,status"
  );
  const links = await readTarget(
    "hoa_member_units",
    { unit_id: { organization: { _eq: org.id } } },
    "id,unit_id,member_id.id,member_id.member_type"
  );
  const today = new Date().toISOString().slice(0, 10);

  for (const l of rows) {
    const tenant = memberMap.get(l.person) ?? null;
    const unitIds = [...new Set(junction.filter((j) => j.people_id === l.person && j.units_id).map((j) => unitMap.get(j.units_id)))].filter(Boolean) as string[];
    if (!tenant || unitIds.length !== 1) {
      tally("leases", "skipped");
      notes.push(`lease #${l.id} skipped: tenant ${tenant ? "matched" : "not matched"}, ${unitIds.length} units for legacy person ${l.person}`);
      continue;
    }
    const unit = unitIds[0]!;
    // The only ended value that fits a lease that ran its term; `terminated` is an early end.
    if (!l.finish || l.finish >= today) {
      tally("leases", "skipped");
      notes.push(`lease #${l.id} skipped: it has not ended (finish ${l.finish ?? "none"}); no status was decided for that`);
      continue;
    }
    const owners = [
      ...new Set(links.filter((x) => x.unit_id === unit && x.member_id?.member_type === "owner").map((x) => x.member_id.id as string)),
    ];
    const owner = owners.length === 1 ? owners[0]! : null;
    const match = existing.find((e) => e.unit === unit && e.tenant === tenant && normTs(e.start_date).slice(0, 10) === (l.start ?? "")) ?? null;
    let document: string | null = null;
    if (l.file && !match?.document) document = await copyFile(l.file, await orgFolder(org, "Records", "Leases"), "lease documents");
    const res = await createOrFill(
      "hoa_leases",
      {
        organization: org.id,
        unit,
        tenant,
        owner,
        start_date: dateInputToTimestamp(l.start),
        end_date: dateInputToTimestamp(l.finish),
        document,
        status: "expired",
      },
      "leases",
      { existing: match, createOnly: ["status"] }
    );
    notes.push(
      `lease #${l.id} ${res.outcome}: unit ${unit}, tenant ${tenant}, owner ${owner ?? `none (${owners.length} owner members)`}, ` +
        `${l.start} → ${l.finish}, document ${document ?? "unchanged"}, status expired${res.filledFields.length ? `, filled ${res.filledFields.join(", ")}` : ""}`
    );
  }
}

// ── Announcement attachments ────────────────────────────────────────────────
/** As `sourceAnnouncementToEmail` in scripts/migrate-1033.ts (that file refuses to run, so it is not imported). */
async function announcementToEmail(orgId: string): Promise<Map<number, string>> {
  const announcements = await readSource("announcements", "id,title,date_sent");
  const emails = await readTarget("hoa_emails", { organization: { _eq: orgId } }, "id,subject,sent_at");
  const byKey = new Map(emails.map((e) => [`${e.subject}|${normTs(e.sent_at)}`, e.id as string]));
  const out = new Map<number, string>();
  for (const a of announcements) {
    const id = byKey.get(`${clean(a.title)}|${normTs(a.date_sent)}`);
    if (id) out.set(a.id, id);
  }
  return out;
}

async function migrateEmailFiles(org: TargetOrg) {
  const rows = await readSource("announcements_files", "id,announcements_id,directus_files_id");
  const emailFor = await announcementToEmail(org.id);
  const linked = await readTarget("hoa_emails_files", { hoa_emails_id: { organization: { _eq: org.id } } }, "id,hoa_emails_id,directus_files_id");
  const have = new Set(linked.map((l) => `${l.hoa_emails_id}|${l.directus_files_id}`));
  const detached: number[] = [];
  const unmatched: number[] = [];

  for (const r of rows) {
    if (!r.announcements_id || !r.directus_files_id) {
      detached.push(r.id);
      tally("email files", "skipped");
      continue;
    }
    const email = emailFor.get(r.announcements_id);
    if (!email) {
      unmatched.push(r.id);
      tally("email files", "skipped");
      continue;
    }
    if (have.has(`${email}|${r.directus_files_id}`)) {
      tally("email files", "skipped");
      continue;
    }
    const file = await copyFile(r.directus_files_id, await orgFolder(org, "Uploads", "Emails"), "attachments");
    if (!file) {
      tally("email files", "skipped");
      continue;
    }
    if (!DRY) await tgt(`/items/hoa_emails_files`, { method: "POST", body: JSON.stringify({ hoa_emails_id: email, directus_files_id: file }) });
    have.add(`${email}|${file}`);
    tally("email files", "created");
  }

  notes.push(`announcements_files: ${rows.length} legacy rows, ${detached.length} attached to no announcement, ${unmatched.length} with no matching email`);
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\n🏢 1033 Lenox phase 3 (residency and records)${DRY ? "  (DRY RUN — no writes)" : ""}`);
  console.log(`   source: ${SOURCE_URL}\n   target: ${TARGET_URL}`);
  const org = await getOrg();
  console.log(`   org:    ${org.slug} (${org.id})`);

  await migrateLeases(org);
  await migrateEmailFiles(org);

  printTallies();
  console.log("");
  for (const n of notes) console.log(`   - ${n}`);

  if (!DRY) {
    const file = appendLog(
      "phase3",
      [`\n## Phase 3 run, ${new Date().toISOString()}`, "", "```", ...tallyLines(), "```", "", ...notes.map((n) => `- ${n}`), ""].join("\n")
    );
    console.log(`\n   log appended to ${file}`);
  }
  console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n✅ Phase 3 written.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
